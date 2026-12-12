import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Pagination,
  Select,
  Skeleton,
  Tag,
} from 'antd';
import { AppstoreOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../api/client';
import type { ExtensionGroup } from '../api/types';
import { DownloadButton } from '../components/DownloadButton';
import { PageHero } from '../components/PageHero';
import { Sha256 } from '../components/Sha256';
import { formatBytes, formatDate, formatDay, formatNumber, platformLabel } from '../lib/format';
import { trackSearch } from '../lib/tracker';

const PAGE_SIZE = 12;
const PAGE_SIZE_OPTIONS = [12, 24, 48];

export function ExtensionsPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const category = params.get('category') ?? '';
  const sort = params.get('sort') ?? 'downloads';
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1);
  const pageSize = Math.min(48, Math.max(10, Number(params.get('size') ?? String(PAGE_SIZE)) || PAGE_SIZE));

  const [keyword, setKeyword] = useState(q);
  const [groups, setGroups] = useState<ExtensionGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeVersion, setActiveVersion] = useState('');

  useEffect(() => {
    setKeyword(q);
  }, [q]);

  const updateParams = (patch: Record<string, string | undefined>, resetPage = true): void => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === '') next.delete(key);
      else next.set(key, value);
    }
    if (resetPage) next.delete('page');
    setParams(next, { replace: true });
  };

  const load = useCallback(() => {
    setLoading(true);
    api
      .get<{ items: ExtensionGroup[] }>(
        `/api/public/extension-groups${qs({ q, category, sort })}`,
      )
      .then((result) => setGroups(result.items))
      .catch(() => setGroups([]))
      .finally(() => setLoading(false));
  }, [q, category, sort]);

  useEffect(() => {
    load();
  }, [load]);

  const categories = useMemo(
    () => [...new Set(groups.flatMap((group) => group.categories))].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [groups],
  );

  const paged = groups.slice((page - 1) * pageSize, page * pageSize);
  const selected = groups.find((group) => group.id === selectedId) ?? null;
  const version =
    selected?.versions.find((item) => item.version === activeVersion) ?? selected?.versions[0] ?? null;

  useEffect(() => {
    setActiveVersion(selected?.latestVersion ?? '');
  }, [selectedId, selected?.latestVersion]);

  const submitSearch = (): void => {
    const value = keyword.trim();
    if (value) trackSearch(value);
    updateParams({ q: value || undefined });
  };

  return (
    <>
      <PageHero
        icon={<AppstoreOutlined />}
        title="离线插件市场"
        description="已缓存的 .vsix 插件包，按插件名、版本与平台归档，可直接下载安装。"
      />

      <div className="container section">
        <div className="toolbar">
          <Input
            allowClear
            style={{ width: 300 }}
            prefix={<SearchOutlined style={{ color: '#7c93a9' }} />}
            placeholder="搜索插件名、Publisher 或描述"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onPressEnter={submitSearch}
          />
          <Button type="primary" onClick={submitSearch}>
            搜索
          </Button>
          <Select
            allowClear
            style={{ width: 200 }}
            placeholder="全部分类"
            value={category || undefined}
            options={categories.map((item) => ({ value: item, label: item }))}
            onChange={(value) => updateParams({ category: value })}
          />
          <Select
            style={{ width: 160 }}
            value={sort}
            options={[
              { value: 'downloads', label: '按下载量' },
              { value: 'updated', label: '按更新时间' },
              { value: 'name', label: '按名称' },
            ]}
            onChange={(value) => updateParams({ sort: value })}
          />
          <Button icon={<ReloadOutlined />} onClick={load}>
            刷新
          </Button>
          <span style={{ marginLeft: 'auto', color: '#6b7f94', fontSize: 12.5 }}>
            共 {formatNumber(groups.length)} 个插件
          </span>
        </div>

        {loading ? (
          <div className="ext-grid">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="panel">
                <Skeleton active avatar paragraph={{ rows: 3 }} />
              </div>
            ))}
          </div>
        ) : paged.length > 0 ? (
          <>
            <div className="ext-grid">
              {paged.map((group) => (
                <ExtensionGroupCard
                  key={group.id}
                  group={group}
                  onClick={() => {
                    setSelectedId(group.id);
                    setActiveVersion(group.latestVersion);
                  }}
                />
              ))}
            </div>
            {groups.length > 0 ? (
              <div className="list-footer">
                <Pagination
                  current={page}
                  pageSize={pageSize}
                  total={groups.length}
                  showSizeChanger
                  pageSizeOptions={PAGE_SIZE_OPTIONS}
                  showTotal={(total) => `共 ${total} 个插件`}
                  onChange={(nextPage, nextSize) =>
                    updateParams({ page: String(nextPage), size: String(nextSize) }, false)
                  }
                />
              </div>
            ) : null}
          </>
        ) : (
          <div className="panel empty-wrap">
            <Empty description="没有符合条件的已缓存插件">
              <a href="/docs?tab=admin-guide">查看管理员上传与缓存指南</a>
            </Empty>
          </div>
        )}
      </div>

      <Drawer
        open={Boolean(selected)}
        onClose={() => setSelectedId(null)}
        width={640}
        title={selected ? `${selected.displayName} · ${selected.publisher}` : '插件详情'}
      >
        {selected ? (
          <div className="stack">
            <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
              <div className="ext-icon" style={{ width: 58, height: 58, fontSize: 22 }}>
                {selected.iconUrl ? (
                  <img src={selected.iconUrl} alt="" />
                ) : (
                  selected.displayName.slice(0, 1).toUpperCase()
                )}
              </div>
              <div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>{selected.displayName}</div>
                <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                  {selected.id} · {selected.versionCount} 个版本 · {selected.packageCount} 个平台包
                </div>
              </div>
            </div>

            <div className="chip-row">
              {selected.categories.map((item) => (
                <Tag key={item} style={{ borderRadius: 999 }}>
                  {item}
                </Tag>
              ))}
              {version?.engineRange ? (
                <Tag color="blue" style={{ borderRadius: 999 }}>
                  VS Code {version.engineRange}
                </Tag>
              ) : null}
            </div>

            <p style={{ color: '#425466', lineHeight: 1.85, margin: 0, whiteSpace: 'pre-wrap' }}>
              {selected.description || '暂无描述'}
            </p>

            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="Publisher">{selected.publisher}</Descriptions.Item>
              <Descriptions.Item label="下载量">
                {formatNumber(selected.downloadCount)}
              </Descriptions.Item>
              <Descriptions.Item label="版本数">{selected.versionCount}</Descriptions.Item>
              <Descriptions.Item label="更新时间">
                {formatDate(selected.updatedAt)}
              </Descriptions.Item>
              <Descriptions.Item label="依赖" span={2}>
                {selected.dependencies.length > 0 ? (
                  <span className="mono" style={{ fontSize: 12.5, lineHeight: 1.9 }}>
                    {selected.dependencies.join(', ')}
                  </span>
                ) : (
                  <span className="muted">无</span>
                )}
              </Descriptions.Item>
              <Descriptions.Item label="Extension Pack" span={2}>
                {selected.extensionPack.length > 0 ? (
                  <span className="mono" style={{ fontSize: 12.5, lineHeight: 1.9 }}>
                    {selected.extensionPack.join(', ')}
                  </span>
                ) : (
                  <span className="muted">无</span>
                )}
              </Descriptions.Item>
            </Descriptions>

            <div>
              <div className="row-between" style={{ marginBottom: 10 }}>
                <strong style={{ fontSize: 14 }}>版本与平台</strong>
                <span className="muted" style={{ fontSize: 12 }}>
                  选择版本，下载对应平台的 .vsix
                </span>
              </div>
              {selected.versions.length > 1 ? (
                <div className="sw-version-tabs">
                  {selected.versions.map((item) => (
                    <button
                      type="button"
                      key={item.version}
                      className={`sw-version-tab${item.version === version?.version ? ' active' : ''}`}
                      onClick={() => setActiveVersion(item.version)}
                    >
                      v{item.version || '未标注'}
                      <i>{item.packages.length} 平台</i>
                    </button>
                  ))}
                </div>
              ) : null}
              {version ? (
                <div className="ext-version-block">
                  <div className="ext-version-head">
                    <strong>v{version.version}</strong>
                    <span className="muted">
                      {version.packages.length} 个平台 · {formatBytes(version.totalSize)} ·{' '}
                      {formatDay(version.updatedAt)}
                    </span>
                  </div>
                  <div className="ext-platform-list">
                    {version.packages.map((pkg) => (
                      <div key={pkg.id} className="ext-platform-item">
                        <div className="ext-platform-main">
                          <span className={`platform-tag${pkg.platform === 'universal' ? ' platform-universal' : ''}`}>
                            {platformLabel(pkg.platform)}
                          </span>
                          <span className="muted" style={{ fontSize: 12 }}>
                            {formatBytes(pkg.sizeBytes)}
                          </span>
                        </div>
                        <div className="ext-platform-file mono" title={pkg.filename}>
                          {pkg.filename}
                        </div>
                        <div className="ext-platform-foot">
                          <Sha256 value={pkg.sha256} length={16} />
                          <DownloadButton
                            resourceType="extension"
                            artifactId={pkg.id}
                            filename={pkg.filename}
                            size="small"
                            label="下载"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <Empty description="没有可用版本" />
              )}
            </div>
          </div>
        ) : null}
      </Drawer>
    </>
  );
}

function ExtensionGroupCard({
  group,
  onClick,
}: {
  group: ExtensionGroup;
  onClick: () => void;
}) {
  return (
    <article
      className="ext-card sw-card-group"
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') onClick();
      }}
    >
      <div className="ext-head">
        <div className="ext-icon">
          {group.iconUrl ? (
            <img src={group.iconUrl} alt="" loading="lazy" />
          ) : (
            group.displayName.slice(0, 1).toUpperCase()
          )}
        </div>
        <div className="ext-name">
          <h3 title={group.displayName}>{group.displayName}</h3>
          <div className="ext-publisher">{group.publisher}</div>
        </div>
      </div>
      <p className="ext-desc">{group.description || '暂无插件描述'}</p>
      <div className="chip-row">
        {group.categories.slice(0, 2).map((category) => (
          <span key={category} className="tag-soft">
            {category}
          </span>
        ))}
        <span className="tag-soft">v{group.latestVersion}</span>
      </div>
      <div className="ext-foot">
        <span>{formatNumber(group.downloadCount)} 次下载</span>
        <span>
          {group.versionCount} 个版本 · {group.packageCount} 个平台包
        </span>
      </div>
    </article>
  );
}
