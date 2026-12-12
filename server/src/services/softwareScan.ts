import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config';
import { getDb, nowIso } from '../db';
import { ApiError } from '../http/errors';
import { hashFile, resolveWithin, toRelative } from '../storage/paths';
import { logger } from '../logger';
import { saveIcon } from './icons';
import { detectSoftwareMeta } from './softwareMetaDetect';
import { UNCATEGORIZED, UNKNOWN_VERSION } from './softwareMeta';
import { getSetting } from './settings';

export interface SoftwareScanResult {
  scannedFiles: number;
  added: number;
  updated: number;
  removed: number;
  skipped: number;
  errors: string[];
  durationMs: number;
}

interface FileEntry {
  absolute: string;
  relative: string;
  segments: string[];
  size: number;
}

const SOFTWARE_ROOT = 'software';
/** 上传接口用「通用」占位空版本目录，扫描时视为空版本。 */
const GENERIC_VERSION_DIR = '通用';
const MAX_DEPTH = 5;
/** 单个说明文档上限，避免超大 md 拖慢扫描。 */
const MAX_SIDECAR_BYTES = 512 * 1024;

let scanning = false;

export function isSoftwareScanRunning(): boolean {
  return scanning;
}

async function collectSoftwareFiles(): Promise<FileEntry[]> {
  const root = path.join(config.storageDir, SOFTWARE_ROOT);
  const files: FileEntry[] = [];

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH) return;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (error) {
      // 根目录不存在或不可读时直接返回，避免误判为“文件已删除”。
      if (depth === 0 && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      if (entry.name.startsWith('.') || entry.name.endsWith('.part')) continue;
      try {
        const stats = await fs.promises.stat(absolute);
        const relative = toRelative(absolute);
        files.push({
          absolute,
          relative,
          segments: relative.split('/').slice(1),
          size: stats.size,
        });
      } catch {
        // 扫描期间文件被移除时忽略
      }
    }
  };

  await walk(root, 0);
  return files;
}

function isMarkdown(name: string): boolean {
  return /\.md$/i.test(name);
}

/** 图标类图片：不作为安装包索引，而是关联到同目录的安装包。 */
const ICON_IMAGE_PATTERN = /\.(png|jpe?g|webp|gif)$/i;
const MAX_ICON_BYTES = 512 * 1024;

function isIconImage(name: string): boolean {
  return ICON_IMAGE_PATTERN.test(name);
}

function fileStem(relative: string): string {
  return path.basename(relative, path.extname(relative)).toLowerCase();
}

/** 同目录 readme.md / 说明.md 对该目录下所有安装包生效；<同名>.md 只对单个安装包生效。 */
function loadSidecars(files: FileEntry[]): Map<string, string> {
  const sidecars = new Map<string, string>();
  for (const file of files) {
    if (!isMarkdown(file.segments[file.segments.length - 1])) continue;
    if (file.size > MAX_SIDECAR_BYTES) continue;
    try {
      const content = fs.readFileSync(file.absolute, 'utf8').slice(0, 200_000);
      const dir = file.segments.slice(0, -1).join('/');
      const base = path.basename(file.relative, path.extname(file.relative)).toLowerCase();
      if (base === 'readme' || base === '说明') {
        sidecars.set(`dir:${dir}`, content);
      } else {
        sidecars.set(`file:${dir}/${base}`, content);
      }
    } catch {
      // 读取失败时忽略该说明文件
    }
  }
  return sidecars;
}

function sidecarFor(sidecars: Map<string, string>, file: FileEntry): string {
  const dir = file.segments.slice(0, -1).join('/');
  const base = path
    .basename(file.relative, path.extname(file.relative))
    .toLowerCase();
  const own = sidecars.get(`file:${dir}/${base}`);
  if (own) return own;
  return sidecars.get(`dir:${dir}`) ?? '';
}

interface ParsedLocation {
  category: string;
  name: string;
  version: string;
  /** name/version 是否来自明确的目录层级（<类别>/<软件名>/<版本>），应优先于文件名解析。 */
  fromDir: boolean;
}

/**
 * 目录约定：<类别>/<软件名>/<版本>/<安装包>，兼容浅目录。
 *
 * 用文件名解析出的软件名去定位目录里的「软件名目录」：
 * - 找到时，目录是可信的显式命名：name 用目录名（保留用户大小写/命名），
 *   其前一层为类别、后一层为版本；这样 writer-2.0-setup.msi 不会被小写名覆盖。
 * - 找不到时，回退到文件名解析名，并把首段目录作为类别（兼容 <类别>/<文件>）。
 * 关键：像 software/zcode/ZCode-4.2.0-linux-x64.deb 这种把软件名当目录的情况，
 * 不能把 zcode 当作类别（softwareDirIndex=0 且无前序目录 → 未分类）。
 */
function parseLocation(
  file: FileEntry,
  filename: string,
  detectedName: string,
): ParsedLocation | null {
  const parts = file.segments; // 例：['办公软件','Writer','2.0','writer-2.0-setup.msi']
  const dirs = parts.slice(0, -1); // 去掉文件名，只剩目录段
  if (dirs.length > 3) return null; // 最多 <类别>/<软件名>/<版本> 三层
  const inferred = detectedName || filename.replace(/\.[^.]+$/, '');

  const normalize = (value: string): string =>
    value.trim().toLowerCase().replace(/[\s_.-]+/g, '');

  // 从后往前找与文件名解析名一致的目录层，作为「软件名目录」。
  let softwareDirIndex = -1;
  for (let i = dirs.length - 1; i >= 0; i -= 1) {
    if (normalize(dirs[i]) === normalize(inferred)) {
      softwareDirIndex = i;
      break;
    }
  }

  let category = UNCATEGORIZED;
  let name = inferred;
  let version = '';
  let fromDir = false;

  if (softwareDirIndex >= 0) {
    // 目录里明确有软件名目录：以目录命名为准（保留大小写/命名），文件名仅补版本。
    name = dirs[softwareDirIndex];
    fromDir = true;
    if (softwareDirIndex >= 1) category = dirs[softwareDirIndex - 1];
    const versionDir = dirs[softwareDirIndex + 1];
    if (versionDir && versionDir !== GENERIC_VERSION_DIR) version = versionDir;
  } else if (dirs.length >= 1) {
    // 没有明确的软件名目录：兼容旧约定 <类别>/<文件>，首段作为类别。
    category = dirs[0];
  }

  return { category, name, version, fromDir };
}

function scanSoftwarePackages(
  files: FileEntry[],
  result: SoftwareScanResult,
  recordError: (message: string) => void,
): Promise<void> {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, stored_path, size_bytes FROM software_packages')
    .all() as Array<{ id: number; stored_path: string; size_bytes: number }>;
  const byPath = new Map(rows.map((row) => [row.stored_path, row]));
  const sidecars = loadSidecars(files);

  // 两遍分类：先收集安装包文件名，再判断图片是否为图标（icon.* 或与安装包同名/前缀同名）。
  // 与安装包无关的图片保持旧行为，仍按安装包索引。
  const packageFiles: FileEntry[] = [];
  const imageFiles: FileEntry[] = [];
  for (const file of files) {
    const filename = file.segments[file.segments.length - 1];
    if (isMarkdown(filename)) continue;
    if (isIconImage(filename)) imageFiles.push(file);
    else packageFiles.push(file);
  }

  const stemsByDir = new Map<string, string[]>();
  for (const file of packageFiles) {
    const dir = file.segments.slice(0, -1).join('/');
    const stems = stemsByDir.get(dir) ?? [];
    stems.push(fileStem(file.relative));
    stemsByDir.set(dir, stems);
  }

  const matchesInstaller = (dir: string, imageStem: string): boolean => {
    const stems = stemsByDir.get(dir);
    return Boolean(
      stems?.some(
        (stem) =>
          stem === imageStem ||
          (stem.startsWith(imageStem) &&
            stem.length > imageStem.length &&
            /[-._ +]/.test(stem[imageStem.length])),
      ),
    );
  };

  const dirIcons = new Map<string, string>();
  const stemIcons = new Map<string, string>();
  for (const image of imageFiles) {
    const dir = image.segments.slice(0, -1).join('/');
    const stem = fileStem(image.relative);
    if (stem === 'icon' || stem === '图标') {
      dirIcons.set(dir, image.relative);
    } else if (image.size <= MAX_ICON_BYTES && matchesInstaller(dir, stem)) {
      stemIcons.set(`${dir}/${stem}`, image.relative);
    } else {
      packageFiles.push(image);
    }
  }

  /** 安装包的图标：优先同名图片，其次目录级 icon.*。 */
  const iconFor = (file: FileEntry): string | null => {
    const dir = file.segments.slice(0, -1).join('/');
    const stem = fileStem(file.relative);
    const matched = [...stemIcons.keys()].find((key) => {
      if (!key.startsWith(`${dir}/`)) return false;
      const imageStem = key.slice(dir.length + 1);
      return (
        stem === imageStem ||
        (stem.startsWith(imageStem) &&
          stem.length > imageStem.length &&
          /[-._ +]/.test(stem[imageStem.length]))
      );
    });
    return (matched ? stemIcons.get(matched) : null) ?? dirIcons.get(dir) ?? null;
  };

  const seen = new Set<string>();

  const insert = db.prepare(
    `INSERT INTO software_packages
      (name, version, platform, category, categories, description_md, filename, stored_path, icon_path, size_bytes, sha256, source, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scan', ?)
     ON CONFLICT(stored_path) DO UPDATE SET
       filename = excluded.filename,
       size_bytes = excluded.size_bytes,
       sha256 = excluded.sha256,
       verified_at = NULL,
       icon_path = COALESCE(software_packages.icon_path, excluded.icon_path),
       updated_at = excluded.updated_at`,
  );

  const importIcon = async (iconRelative: string): Promise<string | null> => {
    try {
      const data = await fs.promises.readFile(resolveWithin(iconRelative));
      const ext = path.extname(iconRelative).replace('.', '') || 'png';
      return await saveIcon(data, ext);
    } catch {
      return null;
    }
  };

  return (async () => {
    for (const file of packageFiles) {
      const filename = file.segments[file.segments.length - 1];
      // 先从文件名识别软件名，parseLocation 需要它来区分「软件名目录」与「类别目录」。
      const detected = detectSoftwareMeta(filename);
      const location = parseLocation(file, filename, detected.name);
      if (!location) {
        recordError(`跳过 ${file.relative}：目录层级过深，应为 <分类>/<软件名>/<版本>/<文件>`);
        result.skipped += 1;
        continue;
      }
      const key = file.relative;
      if (seen.has(key)) {
        result.skipped += 1;
        continue;
      }
      seen.add(key);

      const existing = byPath.get(file.relative);
      if (existing && existing.size_bytes === file.size) continue;

      try {
        const sha256 = await hashFile(file.absolute);
        const description = existing ? undefined : sidecarFor(sidecars, file);
        const iconRelative = iconFor(file);
        const iconPath =
          iconRelative && iconRelative.length <= 1024 ? await importIcon(iconRelative) : null;
        // 目录层级已明确给出软件名/版本时（<类别>/<软件名>/<版本>/<文件>），以目录为准，
        // 保留用户的显式命名与大小写（如 Writer / Viewer）；只有浅目录（无软件名目录、
        // 文件名带「版本 + 平台」，如 node-v20-linux-x64.tar.gz）才以文件名解析结果为准，
        // 从而把同一软件的各平台包归到同一 name/version。
        const structured = Boolean(detected.version && detected.platform);
        const packageName = location.fromDir ? location.name : structured ? detected.name : location.name;
        // 无版本（既无文件名版本也无目录版本）统一归入「未知版本」。
        const packageVersion =
          (location.fromDir ? location.version : structured ? detected.version : location.version) ||
          UNKNOWN_VERSION;
        const category = location.category || UNCATEGORIZED;
        const info = insert.run(
          packageName,
          packageVersion,
          detected.platform,
          category,
          JSON.stringify([category]),
          description ?? '',
          filename,
          file.relative,
          iconPath,
          file.size,
          sha256,
          nowIso(),
        );
        if (info.changes > 0) {
          if (existing) result.updated += 1;
          else result.added += 1;
        }
      } catch (error) {
        recordError(`无法导入 ${file.relative}：${(error as Error).message}`);
      }
    }
  })();
}

function removeMissingSoftware(result: SoftwareScanResult): void {
  const db = getDb();
  const rows = db
    .prepare("SELECT id, stored_path FROM software_packages WHERE stored_path LIKE 'software/%'")
    .all() as Array<{ id: number; stored_path: string }>;
  for (const row of rows) {
    let exists = false;
    try {
      exists = fs.existsSync(resolveWithin(row.stored_path));
    } catch {
      exists = false;
    }
    if (exists) continue;
    db.prepare('DELETE FROM software_packages WHERE id = ?').run(row.id);
    result.removed += 1;
  }
}

/**
 * 扫描 data/files/software 目录：
 * - 层级约定 <类别>/<软件名>/<版本>/<安装包文件>，兼容浅目录；
 *   文件名能解析出软件名/版本/平台时以文件名为准，且软件名目录不会被误当类别；
 *   无版本统一归入「未知版本」；
 * - 同目录 readme.md / 说明.md 或 <同名>.md 作为安装包说明导入；
 * - 同目录 icon.png 或 <同名>.png/jpg/webp/gif 作为安装包图标导入（不索引为安装包）；
 * - 已存在文件大小变化时重算 SHA256；文件被删除时移除索引（说明编辑不受影响）。
 */
export async function scanSoftware(): Promise<SoftwareScanResult> {
  if (scanning) {
    throw new ApiError(409, 'SCAN_RUNNING', '软件包目录扫描正在进行，请稍后再试');
  }
  scanning = true;
  const started = Date.now();
  const result: SoftwareScanResult = {
    scannedFiles: 0,
    added: 0,
    updated: 0,
    removed: 0,
    skipped: 0,
    errors: [],
    durationMs: 0,
  };
  const errors: string[] = [];
  const recordError = (message: string): void => {
    if (errors.length < 50) errors.push(message);
  };

  try {
    const files = await collectSoftwareFiles();
    result.scannedFiles = files.length;
    await scanSoftwarePackages(files, result, recordError);
    removeMissingSoftware(result);
    result.errors = errors;
    result.durationMs = Date.now() - started;
    return result;
  } finally {
    scanning = false;
  }
}

const CHECK_INTERVAL_MS = 60 * 1000;

/** 周期自动扫描：间隔 software.scan_interval_minutes（0 = 关闭自动扫描）。 */
export function startSoftwareScanJob(): () => void {
  let stopped = false;
  let lastScanAt = 0;

  const tick = (): void => {
    if (stopped) return;
    const intervalMinutes = Number(getSetting<number>('software.scan_interval_minutes')) || 0;
    if (intervalMinutes > 0 && Date.now() - lastScanAt >= intervalMinutes * 60 * 1000) {
      lastScanAt = Date.now();
      void scanSoftware().catch((error) => {
        if ((error as ApiError).code !== 'SCAN_RUNNING') {
          logger.warn({ err: error }, '软件包自动扫描失败');
        }
      });
    }
    timer = setTimeout(tick, CHECK_INTERVAL_MS);
    timer.unref();
  };

  let timer: NodeJS.Timeout | null = null;
  timer = setTimeout(tick, CHECK_INTERVAL_MS);
  timer.unref();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
  };
}
