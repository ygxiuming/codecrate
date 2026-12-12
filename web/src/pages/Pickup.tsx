import { useState } from 'react';
import { Alert, Button, Input, Tag, Typography } from 'antd';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  DownloadOutlined,
  LockOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SendOutlined,
} from '@ant-design/icons';
import { api } from '../api/client';
import type { ShareRedeemResult } from '../api/types';
import { PageHero } from '../components/PageHero';
import { formatBytes, formatDate } from '../lib/format';

const PICKUP_STEPS = [
  { icon: <SendOutlined />, title: '获取取件码', desc: '由分享者提供' },
  { icon: <QrcodeOutlined />, title: '输入取件码', desc: '在下方填写' },
  { icon: <CheckCircleOutlined />, title: '确认文件信息', desc: '核对名称与大小' },
  { icon: <DownloadOutlined />, title: '下载文件', desc: '链接 15 分钟内有效' },
];

export function PickupPage() {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ShareRedeemResult | null>(null);

  const redeem = async (): Promise<void> => {
    const value = code.trim().toUpperCase();
    if (!value) {
      setError('请输入取件码');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const data = await api.post<ShareRedeemResult>('/api/share/redeem', { code: value });
      setResult(data);
    } catch (redeemError) {
      setError((redeemError as Error).message);
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  const reset = (): void => {
    setResult(null);
    setCode('');
    setError('');
  };

  return (
    <>
      <PageHero
        icon={<QrcodeOutlined />}
        title="取件中心"
        description="输入对方提供的取件码，即可在有效期内下载文件。无需登录，取件码即凭证。"
        extra={
          <Tag color="purple" icon={<LockOutlined />} style={{ borderRadius: 999 }}>
            免登录 · 凭码领取
          </Tag>
        }
        tone="private"
      />

      <div className="container section">
        <div className="zone-upload-card zone-pickup-card">
          <div className="zone-upload-head">
            <span className="zone-upload-icon zone-upload-icon-private">
              <QrcodeOutlined />
            </span>
            <div className="zone-upload-heading">
              <h3>{result ? '取件成功' : '输入取件码'}</h3>
              <p>
                {result
                  ? '请核对文件信息后下载，下载链接 15 分钟内有效'
                  : '取件码由分享者生成，通常为一串字母与数字'}
              </p>
            </div>
          </div>

          <div className="zone-upload-body">
            {result ? (
              <div className="stack" style={{ gap: 16 }}>
                <Alert
                  type="success"
                  showIcon
                  icon={<CheckCircleOutlined />}
                  message="取件成功"
                  description={`下载链接 15 分钟内有效，过期后需重新取件。文件将于 ${formatDate(result.expiresAt)} 过期。`}
                />
                <div className="zone-file-item">
                  <div className="row-between">
                    <strong style={{ wordBreak: 'break-all', fontSize: 14 }}>{result.filename}</strong>
                    <Tag color="blue" style={{ borderRadius: 999, margin: 0 }}>
                      {formatBytes(result.sizeBytes)}
                    </Tag>
                  </div>
                  <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
                    <ClockCircleOutlined style={{ marginRight: 5 }} />
                    到期时间 {formatDate(result.expiresAt)}
                  </div>
                  {result.note ? (
                    <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                      备注：{result.note}
                    </div>
                  ) : null}
                  <div style={{ marginTop: 6 }}>
                    <span className="muted mono" style={{ fontSize: 12 }}>
                      SHA256 {result.sha256.slice(0, 32)}…
                    </span>
                  </div>
                  <div className="zone-actions">
                    <span className="muted zone-actions-tip">
                      <SafetyCertificateOutlined style={{ marginRight: 6 }} />
                      下载采用断点续传，请用浏览器直接打开链接
                    </span>
                    <div className="zone-actions-buttons">
                      <Button icon={<ReloadOutlined />} onClick={reset}>
                        继续取件
                      </Button>
                      <Button
                        type="primary"
                        icon={<DownloadOutlined />}
                        onClick={() => {
                          window.location.href = result.downloadUrl;
                        }}
                      >
                        下载文件
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="stack" style={{ gap: 14 }}>
                <Input
                  size="large"
                  placeholder="输入 8 位取件码"
                  prefix={<QrcodeOutlined style={{ color: '#7c93a9' }} />}
                  value={code}
                  onChange={(event) => setCode(event.target.value.toUpperCase())}
                  onPressEnter={() => void redeem()}
                  maxLength={16}
                  status={error ? 'error' : undefined}
                  style={{ fontFamily: 'monospace', letterSpacing: 3 }}
                />
                {error ? (
                  <div style={{ color: '#d92d20', fontSize: 12.5 }}>{error}</div>
                ) : null}
                <div className="zone-actions zone-actions-flat">
                  <span className="muted zone-actions-tip">
                    <SafetyCertificateOutlined style={{ marginRight: 6 }} />
                    取件码由分享者在「文件共享区 → 私人传递」生成；连续错误会被暂时限制
                  </span>
                  <Button type="primary" size="large" loading={loading} onClick={() => void redeem()}>
                    立即取件
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="panel zone-guide" style={{ marginTop: 18 }}>
          <div className="row-between">
            <strong style={{ fontSize: 14 }}>取件流程</strong>
            <span className="muted" style={{ fontSize: 12 }}>
              <LockOutlined style={{ marginRight: 5 }} />
              取件码即凭证，请勿外传
            </span>
          </div>
          <div className="zone-guide-steps">
            {PICKUP_STEPS.map((step, index) => (
              <div className="zone-guide-step" key={step.title}>
                <span className="zone-step-index">{index + 1}</span>
                <span className="zone-step-icon">{step.icon}</span>
                <div className="zone-step-text">
                  <strong>{step.title}</strong>
                  <span>{step.desc}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <Typography.Paragraph
          type="secondary"
          style={{ fontSize: 12.5, textAlign: 'center', margin: '18px 0 0' }}
        >
          取件页不受前台访问码限制——取件码本身就是凭证。
        </Typography.Paragraph>
      </div>
    </>
  );
}
