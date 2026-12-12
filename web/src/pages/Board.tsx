import { Tag } from 'antd';
import { CommentOutlined } from '@ant-design/icons';
import { CommentSection } from '../components/CommentSection';
import { PageHero } from '../components/PageHero';

export function BoardPage() {
  return (
    <>
      <PageHero
        icon={<CommentOutlined />}
        title="留言板"
        description="内网公共留言区：反馈问题、求资源、交流使用技巧。发表评论会自动展示你的内网 IPv4。"
        extra={
          <Tag color="blue" icon={<CommentOutlined />} style={{ borderRadius: 999 }}>
            内网公共区
          </Tag>
        }
      />
      <div className="container section">
        <CommentSection
          targetType="board"
          targetId={0}
          title="全部留言"
          description="文明留言，管理员会定期整理；可回复、可被置顶，回复最多两级。"
        />
      </div>
    </>
  );
}
