import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Descriptions,
  Input,
  Pagination,
  Popconfirm,
  Segmented,
  Space,
  Table,
  Tag,
  Tooltip,
  Upload,
  message,
} from 'antd';
import { InboxOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { api, qs } from '../../api/client';
import type { ExtensionGroup, StorageArtifact } from '../../api/types';
import { DownloadButton } from '../../components/DownloadButton';
import { Sha256 } from '../../components/Sha256';
import { formatBytes, formatDate, formatNumber, platformLabel } from '../../lib/format';

interface UploadResult {
  artifactId: number;
  filename: string;
  sizeBytes: number;
  sha256: string;
  iconUrl: string | null;
  metadata: {
    extensionId: string;
    publisher: string;
    name: string;
    version: string;
    displayName: string;
    description: string;
    engineRange?: string;
    categories: string[];
    keywords: string[];
    dependencies: string[];
    extensionPack: string[];
    license?: string;
    repositoryUrl?: string;
    homepage?: string;
  };
}

export function ExtensionsAdminPage() {
  const [groups, setGroups] = useState<ExtensionGroup[]>([]);
  const [list, setList] = useState<{ items: StorageArtifact[]; total: number } | null>(null);
  const [viewMode, setViewMode] = useState<'group' | 'list'>('group');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState<UploadResult | null>(null);
  const [keyword, setKeyword] = useState('');
  const [q, setQ] = useState('');
  const [listPage, setListPage] = useState(1);
  const [listPageSize, setListPageSize] = useState(20);
  const [activeVersions, setActiveVersions] = useState<Record<string, string>>({});

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      api.get<{ items: ExtensionGroup[] }>(`/api/admin/extensions/groups${qs({ q: q || undefined })}`),
      api.get<{ items: StorageArtifact[]; total: number; page: number; pageSize: number }>(
        `/api/admin/extensions${qs({ page: listPage, pageSize: listPageSize, q: q || undefined })}`,
      ),
    ])
      .then(([groupResult, listResult]) => {
        setGroups(groupResult.items);
        setList(listResult);
      })
      .catch((error) => message.error((error as Error).message))
      .finally(() => setLoading(false));
  }, [q, listPage, listPageSize]);

  useEffect(() => {
    load();
  }, [load]);

  const handleUpload = async (file: File): Promise<void> => {
    setUploading(true);
    try {
      const result = await api.upload<UploadResult>('/api/admin/extensions/upload', file);
      setUploadResult(result);
      message.success(`插件 ${result.metadata.extensionId}@${result.metadata.version} 已入库`);
      load();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const remove = async (id: number): Promise<void> => {
    try {
      await api.del(`/api/admin/extensions/${id}`);
      message.success('已删除该平台安装包');
      load();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  return (
    <div className="stack">
      <div className="page-title">
        <h2>插件管理</h2>
        <p>按插件名、版本与平台分层管理；上传 .vsix 后系统自动解析元数据并入库。</p>
      </div>

      <div className="panel">
        <Upload.Dragger
          name="file"
          accept=".vsix"
          multiple={false}
          showUploadList={false}
          disabled={uploading}
          beforeUpload={(file: File) => {
            if (!/\.vsix$/i.test(file.name)) {
              message.error('只允许上传 .vsix 文件');
              return Upload.LIST_IGNORE;
            }
            void handleUpload(file);
            return Upload.LIST_IGNORE;
          }}
        >
          <p className="ant-upload-drag-icon">
            <InboxOutlined />
          </p>
          <p className="ant-upload-text">点击或拖拽 .vsix 文件到此处上传</p>
          <p className="ant-upload-hint">
            {uploading ? '正在上传并解析元数据…' : '系统会解析 Publisher、版本、引擎范围、依赖、分类与图标'}
          </p>
        </Upload.Dragger>

        {uploadResult ? (
          <div style={{ marginTop: 18 }}>
            <Alert
              type="success"
              showIcon
              message={`解析成功：${uploadResult.metadata.displayName} v${uploadResult.metadata.version}`}
              style={{ marginBottom: 14 }}
            />
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="插件 ID">{uploadResult.metadata.extensionId}</Descriptions.Item>
              <Descriptions.Item label="Publisher">{uploadResult.metadata.publisher}</Descriptions.Item>
              <Descriptions.Item label="引擎范围">
                {uploadResult.metadata.engineRange ?? '未声明'}
              </Descriptions.Item>
              <Descriptions.Item label="大小">{formatBytes(uploadResult.sizeBytes)}</Descriptions.Item>
              <Descriptions.Item label="分类" span={2}>
                {uploadResult.metadata.categories.map((item) => (
                  <Tag key={item} style={{ borderRadius: 999 }}>
                    {item}
                  </Tag>
                ))}
              </Descriptions.Item>
              <Descriptions.Item label="SHA256" span={2}>
                <Sha256 value={uploadResult.sha256} compact={false} />
              </Descriptions.Item>
            </Descriptions>
          </div>
        ) : null}
      </div>

      <div className="panel">
        <div className="toolbar-inline" style={{ marginBottom: 14 }}>
          <Segmented<'group' | 'list'>
            value={viewMode}
            options={[
              { value: 'group', label: '按插件分组' },
              { value: 'list', label: '文件列表' },
            ]}
            onChange={setViewMode}
          />
          <Input
            allowClear
            style={{ width: 280 }}
            prefix={<SearchOutlined style={{ color: '#7c93a9' }} />}
            placeholder="搜索插件名、Publisher 或文件名"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onPressEnter={() => setQ(keyword.trim())}
          />
          <Button onClick={() => setQ(keyword.trim())}>搜索</Button>
          <Button icon={<ReloadOutlined />} onClick={load}>
            刷新
          </Button>
          <span style={{ marginLeft: 'auto' }} className="muted">
            {viewMode === 'group'
              ? `共 ${formatNumber(groups.length)} 个插件`
              : `共 ${formatNumber(list?.total ?? 0)} 个安装包`}
          </span>
        </div>

        {viewMode === 'group' ? (
          <div className="sw-groups">
            {loading ? (
              <div className="panel"><Table loading dataSource={[]} columns={[]} pagination={false} /></div>
            ) : groups.length > 0 ? (
              groups.map((group) => {
                const activeVersion =
                  activeVersions[group.id] ?? group.versions[0]?.version ?? '';
                const versionRow =
                  group.versions.find((item) => item.version === activeVersion) ?? group.versions[0];
                return (
                  <div key={group.id} className="sw-group-card panel">
                    <div className="sw-group-head">
                      <div className="sw-group-title">
                        {group.iconUrl ? (
                          <img className="sw-admin-icon" src={group.iconUrl} alt="" loading="lazy" />
                        ) : (
                          <span className="sw-admin-icon sw-admin-icon-fallback">
                            {group.displayName.slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        <span>
                          <strong>{group.displayName}</strong>
                          <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
                            {group.id}
                          </span>
                          <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
                            {group.versionCount} 个版本 · {group.packageCount} 个平台包 ·{' '}
                            {formatBytes(group.totalSize)}
                          </span>
                        </span>
                      </div>
                      <div className="sw-group-actions">
                        {group.categories.slice(0, 3).map((category) => (
                          <Tag key={category} style={{ borderRadius: 999 }}>
                            {category}
                          </Tag>
                        ))}
                      </div>
                    </div>

                    <div className="sw-group-versions">
                      <div className="sw-version-tabs">
                        {group.versions.map((item) => (
                          <button
                            type="button"
                            key={item.version}
                            className={`sw-version-tab${item.version === activeVersion ? ' active' : ''}`}
                            onClick={() =>
                              setActiveVersions((prev) => ({ ...prev, [group.id]: item.version }))
                            }
                          >
                            v{item.version}
                            <i>{item.packages.length} 平台</i>
                          </button>
                        ))}
                      </div>
                      {versionRow ? (
                        <Table
                          rowKey="id"
                          size="small"
                          dataSource={versionRow.packages}
                          pagination={false}
                          columns={[
                            {
                              title: '平台',
                              dataIndex: 'platform',
                              width: 130,
                              render: (value: string) => (
                                <span className={`platform-tag${value === 'universal' ? ' platform-universal' : ''}`}>
                                  {platformLabel(value)}
                                </span>
                              ),
                            },
                            {
                              title: '文件名',
                              dataIndex: 'filename',
                              ellipsis: true,
                              render: (value: string) => (
                                <Tooltip title={value}>
                                  <span className="mono" style={{ fontSize: 12 }}>{value}</span>
                                </Tooltip>
                              ),
                            },
                            {
                              title: '大小',
                              dataIndex: 'sizeBytes',
                              width: 90,
                              render: (value: number) => formatBytes(value),
                            },
                            {
                              title: '下载量',
                              dataIndex: 'downloadCount',
                              width: 80,
                              render: (value: number) => formatNumber(value),
                            },
                            {
                              title: '引擎',
                              dataIndex: 'engineRange',
                              width: 100,
                              render: (value: string | null) => value || <span className="muted">—</span>,
                            },
                            {
                              title: '操作',
                              key: 'actions',
                              width: 150,
                              render: (_, pkg) => (
                                <Space>
                                  <DownloadButton
                                    resourceType="extension"
                                    artifactId={pkg.id}
                                    filename={pkg.filename}
                                    label="下载"
                                    size="small"
                                    buttonType="link"
                                  />
                                  <Popconfirm
                                    title="删除该平台安装包？"
                                    description="会同时删除文件与分类关联，且不可恢复。"
                                    okText="删除"
                                    cancelText="取消"
                                    okButtonProps={{ danger: true }}
                                    onConfirm={() => void remove(pkg.id)}
                                  >
                                    <Button size="small" danger type="link">
                                      删除
                                    </Button>
                                  </Popconfirm>
                                </Space>
                              ),
                            },
                          ]}
                        />
                      ) : null}
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="panel empty-wrap">还没有缓存插件</div>
            )}
          </div>
        ) : (
          <>
            <Table<StorageArtifact>
              rowKey="id"
              size="middle"
              loading={loading}
              dataSource={list?.items ?? []}
              pagination={false}
              scroll={{ x: 1080, y: 520 }}
              columns={[
                {
                  title: '插件',
                  key: 'name',
                  width: 240,
                  render: (_, row) => (
                    <div>
                      <div style={{ fontWeight: 600 }}>{row.display_name || row.extension_id}</div>
                      <div className="muted mono" style={{ fontSize: 11.5 }}>{row.extension_id}</div>
                    </div>
                  ),
                },
                {
                  title: '版本',
                  dataIndex: 'version',
                  width: 140,
                  render: (value: string) => <span className="mono">{value}</span>,
                },
                {
                  title: '平台',
                  dataIndex: 'target_platform',
                  width: 120,
                  render: (value: string) => (
                    <Tag style={{ borderRadius: 999 }}>{platformLabel(value)}</Tag>
                  ),
                },
                {
                  title: '大小',
                  dataIndex: 'size_bytes',
                  width: 100,
                  render: (value: number) => formatBytes(value),
                },
                {
                  title: '操作',
                  key: 'actions',
                  width: 150,
                  fixed: 'right',
                  render: (_, row) => (
                    <Space>
                      <DownloadButton
                        resourceType="extension"
                        artifactId={row.id}
                        filename={row.filename}
                        label="下载"
                        size="small"
                        buttonType="link"
                      />
                      <Popconfirm
                        title="删除该平台安装包？"
                        onConfirm={() => void remove(row.id)}
                        okButtonProps={{ danger: true }}
                      >
                        <Button size="small" danger type="link">删除</Button>
                      </Popconfirm>
                    </Space>
                  ),
                },
              ]}
              locale={{ emptyText: '还没有缓存插件' }}
            />
            <div className="list-footer list-footer-right">
              <Pagination
                current={listPage}
                pageSize={listPageSize}
                total={list?.total ?? 0}
                showSizeChanger
                pageSizeOptions={[10, 20, 50, 100]}
                showTotal={(total) => `共 ${formatNumber(total)} 个安装包`}
                onChange={(nextPage, nextSize) => {
                  setListPage(nextPage);
                  setListPageSize(nextSize);
                }}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
