import { Pagination } from 'antd';

/**
 * 统一的列表分页页脚：可选每页条数 + 显示总数，保持所有列表一致。
 */
export function ListFooter({
  current,
  pageSize,
  total,
  onChange,
  unit = '条',
  align = 'center',
  pageSizeOptions = [10, 20, 50, 100],
}: {
  current: number;
  pageSize: number;
  total: number;
  onChange: (page: number, pageSize: number) => void;
  unit?: string;
  align?: 'center' | 'right';
  pageSizeOptions?: number[];
}) {
  if (total === 0) return null;
  return (
    <div className={`list-footer list-footer-${align}`}>
      <Pagination
        current={current}
        pageSize={pageSize}
        total={total}
        showSizeChanger
        pageSizeOptions={pageSizeOptions.map(String)}
        showTotal={(value, range) =>
          `共 ${value} ${unit} · 当前 ${range[0]}-${range[1]}`
        }
        onChange={onChange}
      />
    </div>
  );
}
