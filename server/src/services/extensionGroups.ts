import { getDb } from '../db';
import { iconPublicUrl } from './icons';
import { compareVersions } from '../utils/semver';

/**
 * VS Code 插件「三层」聚合：插件名称 -> 版本号 -> 平台安装包。
 * 与软件包一致——不新增数据表，直接在查询层按 extension_id / version 分组。
 */

export interface ExtensionGroupPackage {
  id: number;
  version: string;
  platform: string; // '' 表示通用
  filename: string;
  engineRange: string | null;
  sizeBytes: number;
  sha256: string;
  downloadCount: number;
  publishedAt: string | null;
  createdAt: string;
  source: string;
}

export interface ExtensionGroupVersion {
  version: string;
  engineRange: string | null;
  packages: ExtensionGroupPackage[];
  totalSize: number;
  downloadCount: number;
  updatedAt: string;
}

export interface ExtensionGroup {
  id: string; // extensionId，如 ms-python.python
  publisher: string;
  name: string;
  displayName: string;
  description: string;
  categories: string[];
  keywords: string[];
  dependencies: string[];
  extensionPack: string[];
  iconUrl: string | null;
  versions: ExtensionGroupVersion[];
  latestVersion: string;
  versionCount: number;
  packageCount: number;
  totalSize: number;
  downloadCount: number;
  updatedAt: string;
}

interface RawRow {
  id: number;
  extension_id: string;
  publisher: string;
  name: string;
  display_name: string | null;
  version: string;
  target_platform: string;
  description: string | null;
  engine_range: string | null;
  categories: string;
  keywords: string;
  dependencies: string;
  extension_pack: string;
  filename: string;
  icon_path: string | null;
  size_bytes: number;
  sha256: string;
  download_count: number;
  published_at: string | null;
  created_at: string;
  source: string;
}

const SELECT_COLUMNS = `id, extension_id, publisher, name, display_name, version, target_platform,
  description, engine_range, categories, keywords, dependencies, extension_pack, filename, icon_path,
  size_bytes, sha256, download_count, published_at, created_at, source`;

const PLATFORM_ORDER = ['universal', 'win32-x64', 'win32-arm64', 'linux-x64', 'linux-arm64', 'linux-armhf', 'web'];

function parseArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function comparePlatform(a: string, b: string): number {
  const pa = a || 'universal';
  const pb = b || 'universal';
  const ia = PLATFORM_ORDER.indexOf(pa);
  const ib = PLATFORM_ORDER.indexOf(pb);
  if (ia !== -1 && ib !== -1) return ia - ib;
  if (ia !== -1) return -1;
  if (ib !== -1) return 1;
  return pa.localeCompare(pb);
}

function toPackage(row: RawRow): ExtensionGroupPackage {
  return {
    id: row.id,
    version: row.version,
    platform: row.target_platform || 'universal',
    filename: row.filename,
    engineRange: row.engine_range,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    downloadCount: row.download_count,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    source: row.source,
  };
}

export function buildExtensionGroups(rows: RawRow[]): ExtensionGroup[] {
  const byId = new Map<string, Map<string, RawRow[]>>();
  for (const row of rows) {
    const key = row.extension_id.toLowerCase();
    let versions = byId.get(key);
    if (!versions) {
      versions = new Map();
      byId.set(key, versions);
    }
    const list = versions.get(row.version) ?? [];
    list.push(row);
    versions.set(row.version, list);
  }

  const groups: ExtensionGroup[] = [];
  for (const [, versionMap] of byId) {
    const all = [...versionMap.values()].flat();
    const first = all[0];
    const versions: ExtensionGroupVersion[] = [...versionMap.entries()]
      .sort(([a], [b]) => compareVersions(b, a))
      .map(([version, list]) => {
        const packages = list
          .map(toPackage)
          .sort((a, b) => comparePlatform(a.platform, b.platform));
        return {
          version,
          engineRange: list.find((row) => row.engine_range)?.engine_range ?? null,
          packages,
          totalSize: packages.reduce((sum, pkg) => sum + pkg.sizeBytes, 0),
          downloadCount: packages.reduce((sum, pkg) => sum + pkg.downloadCount, 0),
          updatedAt: packages.reduce(
            (latest, pkg) => (pkg.publishedAt && pkg.publishedAt > latest ? pkg.publishedAt : latest),
            '',
          ) || packages.reduce((latest, pkg) => (pkg.createdAt > latest ? pkg.createdAt : latest), ''),
        };
      });

    const withIcon = all.find((row) => row.icon_path);
    const latest = all.find((row) => row.version === versions[0]?.version) ?? first;
    groups.push({
      id: first.extension_id,
      publisher: first.publisher,
      name: first.name,
      displayName: first.display_name || first.name,
      description: latest.description || first.description || '',
      categories: [...new Set(parseArray(latest.categories).concat(parseArray(first.categories)))],
      keywords: parseArray(latest.keywords),
      dependencies: parseArray(latest.dependencies),
      extensionPack: parseArray(latest.extension_pack),
      iconUrl: iconPublicUrl(withIcon?.icon_path ?? null),
      versions,
      latestVersion: versions[0]?.version ?? first.version,
      versionCount: versions.length,
      packageCount: all.length,
      totalSize: all.reduce((sum, row) => sum + row.size_bytes, 0),
      downloadCount: all.reduce((sum, row) => sum + row.download_count, 0),
      updatedAt: all.reduce(
        (latest, row) => (row.published_at && row.published_at > latest ? row.published_at : latest),
        '',
      ) || all.reduce((latest, row) => (row.created_at > latest ? row.created_at : latest), ''),
    });
  }
  return groups;
}

/** 全部插件组，可按关键词/分类过滤（过滤在聚合后做，保证分组完整）。 */
export function listExtensionGroups(options: { search?: string; category?: string } = {}): ExtensionGroup[] {
  const rows = getDb()
    .prepare(`SELECT ${SELECT_COLUMNS} FROM extensions ORDER BY created_at DESC, id DESC`)
    .all() as RawRow[];
  let groups = buildExtensionGroups(rows);
  const search = (options.search ?? '').trim().toLowerCase();
  if (search) {
    groups = groups.filter((group) =>
      [group.id, group.displayName, group.name, group.publisher, group.description]
        .some((value) => value.toLowerCase().includes(search)),
    );
  }
  if (options.category) {
    groups = groups.filter((group) => group.categories.includes(options.category!));
  }
  return groups;
}

/** 单个插件组的完整层级。 */
export function getExtensionGroupById(id: string): ExtensionGroup | null {
  const rows = getDb()
    .prepare(`SELECT ${SELECT_COLUMNS} FROM extensions WHERE extension_id = ? COLLATE NOCASE`)
    .all(id) as RawRow[];
  if (rows.length === 0) return null;
  return buildExtensionGroups(rows)[0] ?? null;
}
