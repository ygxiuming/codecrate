import { Router } from 'express';
import { z } from 'zod';
import { hashPassword } from '../../auth/password';
import { requireOwner } from '../../auth/middleware';
import { getDb, nowIso } from '../../db';
import { asyncHandler, badRequest, conflict, notFound } from '../../http/errors';
import { parseBody } from '../../http/validate';
import { audit } from '../../services/audit';
import { ADMIN_COOKIE } from '../../http/cookies';
import { revokeOtherSessions, revokeSessionsForAdmin } from '../../auth/sessions';

export const adminAccountsRouter = Router();

// 所有账户管理接口都要求 owner。app.ts 已挂 requireAdmin + originGuard。
adminAccountsRouter.use(requireOwner);

const USERNAME_RE = /^[a-z0-9._-]{2,64}$/;
const ROLES = ['owner', 'admin'] as const;
type Role = (typeof ROLES)[number];

interface AdminRow {
  id: number;
  username: string;
  role: Role;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

function listAdmins(): AdminRow[] {
  return getDb()
    .prepare(
      `SELECT id, username, role, last_login_at, created_at, updated_at
       FROM admin_users ORDER BY id`,
    )
    .all() as AdminRow[];
}

function getAdmin(id: number): AdminRow | undefined {
  return getDb()
    .prepare(
      `SELECT id, username, role, last_login_at, created_at, updated_at
       FROM admin_users WHERE id = ?`,
    )
    .get(id) as AdminRow | undefined;
}

function ownerCount(): number {
  const row = getDb()
    .prepare("SELECT COUNT(*) AS n FROM admin_users WHERE role = 'owner'")
    .get() as { n: number };
  return row.n;
}

adminAccountsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({
      items: listAdmins(),
      currentId: req.admin?.id,
      currentRole: req.admin?.role,
    });
  }),
);

const createSchema = z
  .object({
    username: z.string().trim().min(2).max(64),
    password: z.string().min(10, '密码至少 10 位').max(200),
    role: z.enum(ROLES).default('admin'),
  })
  .strict();

adminAccountsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const fields = parseBody(createSchema, req.body);
    const username = fields.username.toLowerCase();
    if (!USERNAME_RE.test(username)) {
      throw badRequest('用户名只能包含小写字母、数字、点、下划线和短横线（2-64 位）');
    }
    const db = getDb();
    const exists = db.prepare('SELECT 1 FROM admin_users WHERE username = ?').get(username);
    if (exists) throw conflict('用户名已存在');
    if (fields.role === 'owner') {
      const existingOwner = db.prepare("SELECT id FROM admin_users WHERE role = 'owner' LIMIT 1").get();
      if (existingOwner) throw badRequest('不可创建第二个超级管理员，如需提升请先降级现有 owner');
    }
    const hash = await hashPassword(fields.password);
    const info = db
      .prepare('INSERT INTO admin_users (username, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(username, hash, fields.role, nowIso(), nowIso());
    audit(req, {
      action: 'admin.account_create',
      targetType: 'admin',
      targetId: username,
      detail: { username, role: fields.role },
    });
    res.status(201).json(getAdmin(Number(info.lastInsertRowid)));
  }),
);

const updateSchema = z
  .object({
    password: z.string().min(10, '密码至少 10 位').max(200).optional(),
    role: z.enum(ROLES).optional(),
  })
  .strict();

adminAccountsRouter.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = Number.parseInt(String(req.params.id), 10);
    if (!Number.isFinite(id) || id < 1) throw badRequest('无效的账户 ID');
    const fields = parseBody(updateSchema, req.body);
    if (fields.password === undefined && fields.role === undefined) {
      throw badRequest('请提供新密码或角色');
    }
    const target = getAdmin(id);
    if (!target) throw notFound('账户不存在');
    const currentId = req.admin?.id ?? -1;
    if (id === currentId && fields.role && fields.role !== target.role) {
      throw badRequest('不能修改自己的角色，防止误操作把自己降级');
    }
    if (target.role === 'owner' && fields.role === 'admin' && ownerCount() <= 1) {
      throw badRequest('至少需要保留一位超级管理员');
    }
    if (fields.role === 'owner' && target.role !== 'owner' && ownerCount() >= 1) {
      throw badRequest('不可设置第二个超级管理员，如需调整请先降级现有 owner');
    }

    const sets: string[] = [];
    const args: Array<string | number> = [];
    if (fields.password !== undefined) {
      sets.push('password_hash = ?');
      args.push(await hashPassword(fields.password));
    }
    if (fields.role !== undefined) {
      sets.push('role = ?');
      args.push(fields.role);
    }
    sets.push('updated_at = ?');
    args.push(nowIso());
    getDb()
      .prepare(`UPDATE admin_users SET ${sets.join(', ')} WHERE id = ?`)
      .run(...args, id);

    // 改密码后让该账户的其它会话立即失效，保留操作者当前会话（若改的是自己）。
    if (fields.password !== undefined) {
      const token = req.cookies?.[ADMIN_COOKIE];
      if (typeof token === 'string' && id === currentId) {
        revokeOtherSessions(id, token);
      } else {
        revokeSessionsForAdmin(id);
      }
    }

    audit(req, {
      action: 'admin.account_update',
      targetType: 'admin',
      targetId: target.username,
      detail: {
        username: target.username,
        roleChanged: fields.role !== undefined ? `${target.role}->${fields.role}` : null,
        passwordChanged: fields.password !== undefined,
      },
    });
    res.json(getAdmin(id));
  }),
);

adminAccountsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = Number.parseInt(String(req.params.id), 10);
    if (!Number.isFinite(id) || id < 1) throw badRequest('无效的账户 ID');
    const target = getAdmin(id);
    if (!target) throw notFound('账户不存在');
    if (id === req.admin?.id) throw badRequest('不能删除自己的账户');
    if (target.role === 'owner' && ownerCount() <= 1) {
      throw badRequest('至少需要保留一位超级管理员');
    }
    getDb().prepare('DELETE FROM admin_users WHERE id = ?').run(id);
    revokeSessionsForAdmin(id);
    audit(req, {
      action: 'admin.account_delete',
      targetType: 'admin',
      targetId: target.username,
      detail: { username: target.username, role: target.role },
    });
    res.json({ ok: true });
  }),
);
