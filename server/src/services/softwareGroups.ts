import { getDb } from '../db';
import { iconPublicUrl } from './icons';
import {
  isUnknownVersion,
  normalizeVersion,
  parseCategoriesColumn,
  parseTagsColumn,
  UNKNOWN_VERSION,
} from './softwareMeta';
import { compareVersions } from '../utils/semver';

/**
 * 软件"三层"聚合：软件名 -> 版本 -> 平台安装包。
 * 与 VSCode 一致——不新增数据表、不迁移，直接把 software_packages 单表
 * 在查询层按 name/version 分组，版本用语义化版本号倒序排列。
 */

export interface GroupPackage {
  id: number;
  version: string;
  platform: string;
  filename: string;
  iconUrl: string | null;
  sizeBytes: number;
  sha256: string;
  downloadCount: number;
  category: string;
  categories: string[];
  tags: string[];
  descriptionMd: string;
  source: string;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GroupVersion {
  version: string;
  packages: GroupPackage[];
  totalSize: number;
  downloadCount: number;
  updatedAt: string;
}

export interface SoftwareGroup {
  name: string;
  category: string;
  categories: string[];
  tags: string[];
  iconUrl: string | null;
  versions: GroupVersion[];
  latestVersion: string;
  versionCount: number;
  packageCount: number;
  totalSize: number;
  downloadCount: number;
  updatedAt: string;
  descriptionMd: string;
}

interface RawRow {
  id: number;
  name: string;
  version: string;
  platform: string;
  category: string;
  categories: string;
  tags: string;
  filename: string;
  icon_path: string | null;
  size_bytes: number;
  sha256: string;
  download_count: number;
  description_md: string;
  source: string;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
}

const SELECT_COLUMNS = `id, name, version, platform, category, categories, tags, filename, icon_path,
  size_bytes, sha256, download_count, description_md, source, verified_at, created_at, updated_at`;

function toPackage(row: RawRow): GroupPackage {
  return {
    id: row.id,
    version: row.version,
    platform: row.platform,
    filename: row.filename,
    iconUrl: iconPublicUrl(row.icon_path),
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    downloadCount: row.download_count,
    category: row.category,
    categories: parseCategoriesColumn(row.categories, row.category),
    tags: parseTagsColumn(row.tags),
    descriptionMd: row.description_md,
    source: row.source,
    verifiedAt: row.verified_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function compareVersionDesc(a: string, b: string): number {
  // 未知版本恒排在已知版本之后。
  if (isUnknownVersion(a) && isUnknownVersion(b)) return 0;
  if (isUnknownVersion(a)) return 1;
  if (isUnknownVersion(b)) return -1;
  return compareVersions(b, a);
}

/** 把原始行构建成三层软件组；调用方保证传入行已按需要的顺序排列。 */
export function buildSoftwareGroups(rows: RawRow[]): SoftwareGroup[] {
  const byName = new Map<string, Map<string, GroupPackage[]>>();
  for (const row of rows) {
    const key = row.name.trim();
    // 空版本统一归入「未知版本」，与写入口保持一致。
    const version = normalizeVersion(row.version);
    let versions = byName.get(key);
    if (!versions) {
      versions = new Map();
      byName.set(key, versions);
    }
    const list = versions.get(version) ?? [];
    list.push(toPackage(row));
    versions.set(version, list);
  }

  const groups: SoftwareGroup[] = [];
  for (const [name, versionMap] of byName) {
    const allPackages = [...versionMap.values()].flat();
    const first = allPackages[0];
    const versions: GroupVersion[] = [...versionMap.entries()]
      .sort(([a], [b]) => compareVersionDesc(a, b))
      .map(([version, packages]) => {
        packages.sort(
          (a, b) =>
            a.platform.localeCompare(b.platform, 'zh-CN') || a.filename.localeCompare(b.filename),
        );
        return {
          version,
          packages,
          totalSize: packages.reduce((sum, pkg) => sum + pkg.sizeBytes, 0),
          downloadCount: packages.reduce((sum, pkg) => sum + pkg.downloadCount, 0),
          updatedAt: packages.reduce(
            (latest, pkg) => (pkg.updatedAt > latest ? pkg.updatedAt : latest),
            packages[0]?.updatedAt ?? '',
          ),
        };
      });

    const tags = [...new Set(allPackages.flatMap((pkg) => pkg.tags))];
    // 一个软件的所有版本/平台包可能分属不同类别，合并去重成为该软件的类别集合。
    const categories = [...new Set(allPackages.flatMap((pkg) => pkg.categories))];
    groups.push({
      name,
      category: first.category,
      categories,
      tags,
      iconUrl: first.iconUrl,
      versions,
      latestVersion: versions[0]?.version ?? '',
      versionCount: versions.length,
      packageCount: allPackages.length,
      totalSize: allPackages.reduce((sum, pkg) => sum + pkg.sizeBytes, 0),
      downloadCount: allPackages.reduce((sum, pkg) => sum + pkg.downloadCount, 0),
      updatedAt: allPackages.reduce(
        (latest, pkg) => (pkg.updatedAt > latest ? pkg.updatedAt : latest),
        first.updatedAt,
      ),
      descriptionMd: allPackages.find((pkg) => pkg.descriptionMd)?.descriptionMd ?? '',
    });
  }
  return groups;
}

/** 取全部软件组（不做分页），用于前端一次性拿到完整层级后自行切版本/平台。 */
export function listAllSoftwareGroups(): SoftwareGroup[] {
  const db = getDb();
  const rows = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM software_packages ORDER BY updated_at DESC, id DESC`)
    .all() as RawRow[];
  return buildSoftwareGroups(rows);
}

/** 按软件名取单个软件组的完整层级；名称精确匹配（大小写不敏感）。 */
export function getSoftwareGroupByName(name: string): SoftwareGroup | null {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT ${SELECT_COLUMNS} FROM software_packages
       WHERE name = ? COLLATE NOCASE ORDER BY updated_at DESC, id DESC`,
    )
    .all(name) as RawRow[];
  if (rows.length === 0) return null;
  return buildSoftwareGroups(rows)[0] ?? null;
}
