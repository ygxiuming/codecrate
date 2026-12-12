import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Alert,
  Button,
  Descriptions,
  Form,
  Input,
  Modal,
  Popconfirm,
  Segmented,
  Space,
  Table,
  Tag,
  Tooltip,
  message,
} from 'antd';
import {
  CheckCircleFilled,
  CrownFilled,
  KeyOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  UserAddOutlined,
  UserDeleteOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { api } from '../../api/client';
import type { AdminAccount, AdminRole } from '../../api/types';
import { formatDate } from '../../lib/format';

interface AccountsResponse {
  items: AdminAccount[];
  currentId: number;
  currentRole: AdminRole;
}

const roleMeta: Record<AdminRole, { label: string; color: string; icon: ReactNode }> = {
  owner: { label: '超级管理员', color: 'gold', icon: <CrownFilled /> },
  admin: { label: '管理员', color: 'blue', icon: <UserOutlined /> },
};

export function AccountsPage() {
  const [data, setData] = useState<AccountsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<'accounts' | 'guide'>('accounts');

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm] = Form.useForm<{ username: string; password: string; confirm: string }>();
  const [creating, setCreating] = useState(false);

  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwdTarget, setPwdTarget] = useState<AdminAccount | null>(null);
  const [pwdForm] = Form.useForm<{ password: string; confirm: string }>();
  const [pwdBusy, setPwdBusy] = useState(false);

  const [roleTarget, setRoleTarget] = useState<AdminAccount | null>(null);
  const [roleBusy, setRoleBusy] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api
      .get<AccountsResponse>('/api/admin/accounts')
      .then(setData)
      .catch((error) => message.error((error as Error).message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const create = async (): Promise<void> => {
    const values = await createForm.validateFields();
    if (values.password !== values.confirm) {
      message.warning('两次输入的密码不一致');
      return;
    }
    setCreating(true);
    try {
      await api.post('/api/admin/accounts', {
        username: values.username,
        password: values.password,
        role: 'admin',
      });
      message.success(`管理账户 ${values.username} 已创建`);
      setCreateOpen(false);
      createForm.resetFields();
      load();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const resetPassword = async (): Promise<void> => {
    if (!pwdTarget) return;
    const values = await pwdForm.validateFields();
    if (values.password !== values.confirm) {
      message.warning('两次输入的密码不一致');
      return;
    }
    setPwdBusy(true);
    try {
      await api.put(`/api/admin/accounts/${pwdTarget.id}`, { password: values.password });
      message.success(`已重置 ${pwdTarget.username} 的密码，其其它会话已失效`);
      setPwdOpen(false);
      pwdForm.resetFields();
      setPwdTarget(null);
      load();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setPwdBusy(false);
    }
  };

  const changeRole = async (target: AdminAccount, next: AdminRole): Promise<void> => {
    setRoleBusy(true);
    try {
      await api.put(`/api/admin/accounts/${target.id}`, { role: next });
      message.success(`已将 ${target.username} 设为${roleMeta[next].label}`);
      setRoleTarget(null);
      load();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setRoleBusy(false);
    }
  };

  const remove = async (target: AdminAccount): Promise<void> => {
    try {
      await api.del(`/api/admin/accounts/${target.id}`);
      message.success(`已删除管理账户 ${target.username}`);
      load();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const columns = [
    {
      title: '账户',
      dataIndex: 'username',
      key: 'username',
      render: (value: string, row: AdminAccount) => (
        <Space direction="vertical" size={2}>
          <Space>
            <span style={{ fontWeight: 600 }}>{value}</span>
            {row.id === data?.currentId ? <Tag color="cyan">当前登录</Tag> : null}
          </Space>
          <span className="muted" style={{ fontSize: 12 }}>
            ID {row.id} · 创建于 {formatDate(row.created_at)}
          </span>
        </Space>
      ),
    },
    {
      title: '角色',
      dataIndex: 'role',
      key: 'role',
      width: 150,
      render: (value: AdminRole) => {
        const meta = roleMeta[value] ?? roleMeta.admin;
        return (
          <Tag color={meta.color} style={{ borderRadius: 999 }}>
            {meta.icon} {meta.label}
          </Tag>
        );
      },
    },
    {
      title: '最近登录',
      dataIndex: 'last_login_at',
      key: 'last_login_at',
      width: 180,
      render: (value: string | null) =>
        value ? formatDate(value) : <span className="muted">从未登录</span>,
    },
    {
      title: '操作',
      key: 'actions',
      width: 220,
      render: (_: unknown, row: AdminAccount) => {
        const isSelf = row.id === data?.currentId;
        const isSoleOwner = row.role === 'owner' && (data?.items.filter((a) => a.role === 'owner').length ?? 0) <= 1;
        return (
          <Space size={4} wrap>
            <Tooltip title="重置该账户密码">
              <Button
                size="small"
                type="link"
                icon={<KeyOutlined />}
                onClick={() => {
                  setPwdTarget(row);
                  pwdForm.resetFields();
                  setPwdOpen(true);
                }}
              >
                改密码
              </Button>
            </Tooltip>
            <Tooltip
              title={
                isSelf
                  ? '不能修改自己的角色'
                  : row.role === 'owner'
                    ? '降级超级管理员（需保留至少一位 owner）'
                    : '提升为超级管理员（只能有一位 owner）'
              }
            >
              <Button
                size="small"
                type="link"
                disabled={isSelf || (row.role === 'admin' && (data?.items.some((a) => a.role === 'owner') ?? false))}
                loading={roleBusy && roleTarget?.id === row.id}
                onClick={() => setRoleTarget(row)}
              >
                {row.role === 'owner' ? '降级' : '设为 owner'}
              </Button>
            </Tooltip>
            <Popconfirm
              title={`删除账户「${row.username}」？`}
              description="该账户的所有会话会立即失效，操作不可恢复。"
              okText="删除"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              disabled={isSelf || isSoleOwner}
              onConfirm={() => void remove(row)}
            >
              <Tooltip title={isSelf ? '不能删除自己' : isSoleOwner ? '至少保留一位超级管理员' : '删除账户'}>
                <Button size="small" danger type="link" icon={<UserDeleteOutlined />} disabled={isSelf || isSoleOwner}>
                  删除
                </Button>
              </Tooltip>
            </Popconfirm>
          </Space>
        );
      },
    },
  ];

  return (
    <div className="stack">
      <div className="row-between">
        <div className="page-title" style={{ marginBottom: 0 }}>
          <h2>管理账户</h2>
          <p>添加、删除管理员并重置密码。仅超级管理员可执行这些操作，所有变更都会写入审计日志。</p>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>
            重新加载
          </Button>
          <Button type="primary" icon={<UserAddOutlined />} onClick={() => setCreateOpen(true)}>
            添加管理员
          </Button>
        </Space>
      </div>

      <Alert
        type="info"
        showIcon
        icon={<SafetyCertificateOutlined />}
        style={{ borderRadius: 10 }}
        message="权限说明"
        description={
          <span style={{ fontSize: 12.5 }}>
            <b>超级管理员（owner）</b>是唯一可进入本页的账户，拥有全部权限并管理其他账户；
            <b>管理员（admin）</b>可使用后台其它功能，但无法看到本页，也无法通过接口绕过限制。
            系统始终保留至少一位 owner。
          </span>
        }
      />

      <div className="panel">
        <div className="row-between" style={{ marginBottom: 14 }}>
          <Segmented
            value={view}
            onChange={(value) => setView(value as 'accounts' | 'guide')}
            options={[
              { label: '账户列表', value: 'accounts', icon: <UserOutlined /> },
              { label: '使用说明', value: 'guide', icon: <SafetyCertificateOutlined /> },
            ]}
          />
          <span className="muted" style={{ fontSize: 12.5 }}>
            共 {data?.items.length ?? 0} 个管理账户
          </span>
        </div>

        {view === 'accounts' ? (
          <Table<AdminAccount>
            rowKey="id"
            size="middle"
            loading={loading}
            dataSource={data?.items ?? []}
            columns={columns}
            pagination={false}
            scroll={{ x: 720 }}
          />
        ) : (
          <div style={{ maxWidth: 760 }}>
            <Descriptions column={1} bordered size="small">
              <Descriptions.Item label="添加管理员">
                点击右上角「添加管理员」，填写用户名与密码（至少 10 位）。新账户默认角色为「管理员」。
              </Descriptions.Item>
              <Descriptions.Item label="重置密码">
                在账户列表点击「改密码」，为该账户设置新密码。保存后该账户的其它登录会话会立即失效。
              </Descriptions.Item>
              <Descriptions.Item label="角色升降级">
                点击「设为 owner」可把某管理员提升为超级管理员；由于系统只允许一位 owner，
                需先把现有 owner 降级后才能提升其他账户。owner 不能修改自己的角色，以免误操作把自己降级。
              </Descriptions.Item>
              <Descriptions.Item label="删除账户">
                不能删除自己，也不能删除唯一的一位 owner。删除后该账户的所有会话立即失效。
              </Descriptions.Item>
              <Descriptions.Item label="忘记 owner 密码">
                可用项目自带的重置命令重新设置初始管理员密码：在容器内执行{' '}
                <code>npm --workspace server run reset-admin</code> 并通过 <code>ADMIN_PASSWORD</code> 提供新密码。
              </Descriptions.Item>
            </Descriptions>
            <Alert
              type="warning"
              showIcon
              style={{ marginTop: 16, borderRadius: 10 }}
              message="安全提示"
              description="请为管理账户设置强密码并妥善保管。所有账户变更都会记录到「日志审计」，便于追溯。"
            />
          </div>
        )}
      </div>

      <Modal
        open={createOpen}
        title={
          <span>
            <UserAddOutlined /> 添加管理员
          </span>
        }
        okText="创建"
        cancelText="取消"
        confirmLoading={creating}
        onOk={() => void create()}
        onCancel={() => {
          setCreateOpen(false);
          createForm.resetFields();
        }}
      >
        <Form form={createForm} layout="vertical" requiredMark={false}>
          <Form.Item
            label="用户名"
            name="username"
            rules={[
              { required: true, message: '请输入用户名' },
              { pattern: /^[a-z0-9._-]{2,64}$/, message: '仅小写字母、数字、点、下划线、短横线，2-64 位' },
            ]}
            extra="登录用户名，创建后不可修改"
          >
            <Input placeholder="如：editor01" autoComplete="off" />
          </Form.Item>
          <Form.Item
            label="初始密码"
            name="password"
            rules={[{ required: true, min: 10, message: '密码至少 10 位' }]}
          >
            <Input.Password placeholder="至少 10 位" autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            label="确认密码"
            name="confirm"
            dependencies={['password']}
            rules={[
              { required: true, message: '请再次输入密码' },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue('password') === value) return Promise.resolve();
                  return Promise.reject(new Error('两次输入的密码不一致'));
                },
              }),
            ]}
          >
            <Input.Password placeholder="再次输入密码" autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={pwdOpen}
        title={pwdTarget ? `重置「${pwdTarget.username}」的密码` : '重置密码'}
        okText="保存"
        cancelText="取消"
        confirmLoading={pwdBusy}
        onOk={() => void resetPassword()}
        onCancel={() => {
          setPwdOpen(false);
          setPwdTarget(null);
          pwdForm.resetFields();
        }}
      >
        <Form form={pwdForm} layout="vertical" requiredMark={false}>
          <Form.Item
            label="新密码"
            name="password"
            rules={[{ required: true, min: 10, message: '密码至少 10 位' }]}
          >
            <Input.Password placeholder="至少 10 位" autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            label="确认新密码"
            name="confirm"
            dependencies={['password']}
            rules={[
              { required: true, message: '请再次输入密码' },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue('password') === value) return Promise.resolve();
                  return Promise.reject(new Error('两次输入的密码不一致'));
                },
              }),
            ]}
          >
            <Input.Password placeholder="再次输入密码" autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={roleTarget !== null}
        title="确认变更角色"
        okText="确认"
        cancelText="取消"
        confirmLoading={roleBusy}
        onOk={() => {
          if (roleTarget) void changeRole(roleTarget, roleTarget.role === 'owner' ? 'admin' : 'owner');
        }}
        onCancel={() => setRoleTarget(null)}
      >
        {roleTarget ? (
          <div>
            <CheckCircleFilled style={{ color: '#1f9d55', marginRight: 8 }} />
            确认将 <b>{roleTarget.username}</b> 从
            <b> {roleMeta[roleTarget.role].label} </b>
            变更为
            <b> {roleMeta[roleTarget.role === 'owner' ? 'admin' : 'owner'].label}</b>？
            {roleTarget.role === 'owner' ? (
              <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>
                降级后该账户仍能使用后台其它功能，但不能再管理账户。
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
