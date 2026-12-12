import type { ReactNode } from 'react';

/**
 * 站内二级页面统一的标题横幅。
 * 所有前台列表/表单页共用，保证「图标 + 标题 + 副标题 + 可选右侧标签」的一致结构。
 */
export function PageHero({
  icon,
  title,
  description,
  extra,
  tone,
}: {
  icon: ReactNode;
  title: string;
  description: ReactNode;
  /** 右上角附加内容，如状态标签、操作入口 */
  extra?: ReactNode;
  /** 主题色：默认蓝色，private 为紫色 */
  tone?: 'default' | 'private';
}): JSX.Element {
  return (
    <div className={`docs-hero page-hero${tone === 'private' ? ' page-hero-private' : ''}`}>
      <div className="container">
        <div className="page-hero-row">
          <div className="page-hero-main">
            <h1>
              <span className="page-hero-icon">{icon}</span>
              {title}
            </h1>
            <p>{description}</p>
          </div>
          {extra ? <div className="page-hero-extra">{extra}</div> : null}
        </div>
      </div>
    </div>
  );
}
