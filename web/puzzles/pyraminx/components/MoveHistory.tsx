import { memo, useLayoutEffect, useRef, useState } from 'react';

const gap = 5;
const cellWidth = 38;
const cellHeight = 24;
const rowPitch = cellHeight + gap;

export default memo(function MoveHistory({
  moves,
  cursor,
}: {
  moves: string[];
  cursor: number;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const virtual = moves.length > 128;
  const [size, setSize] = useState({ columns: 1, visibleRows: 1 });
  const [scrollRow, setScrollRow] = useState(0);
  useLayoutEffect(() => {
    if (!virtual) return;
    const node = scroller.current!;
    function measure() {
      const columns = Math.max(
        1,
        Math.floor((node.clientWidth + gap) / (cellWidth + gap)),
      );
      const visibleRows = Math.ceil(node.clientHeight / rowPitch) + 1;
      setSize((previous) =>
        previous.columns === columns && previous.visibleRows === visibleRows
          ? previous
          : { columns, visibleRows },
      );
    }
    measure();
    setScrollRow(Math.floor(node.scrollTop / rowPitch));
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [virtual]);

  const { columns, visibleRows } = size;
  const rows = Math.ceil(moves.length / columns);
  const firstRow = Math.max(0, Math.min(scrollRow, rows - visibleRows) - 2);
  const lastRow = Math.min(rows, firstRow + visibleRows + 4);
  const start = virtual ? columns * firstRow : 0;
  const visible = virtual ? moves.slice(start, lastRow * columns) : moves;
  return (
    <div
      ref={scroller}
      className="pyr-move-list"
      onScroll={
        virtual
          ? (event) =>
              setScrollRow(Math.floor(event.currentTarget.scrollTop / rowPitch))
          : undefined
      }
    >
      <ol
        start={start + 1}
        style={
          virtual
            ? {
                display: 'grid',
                gridTemplateColumns: `repeat(${columns}, minmax(0, ${cellWidth}px))`,
                gridAutoRows: cellHeight,
                gap,
                paddingTop: firstRow * rowPitch,
                paddingBottom: (rows - lastRow) * rowPitch,
              }
            : undefined
        }
      >
        {visible.map((move, offset) => (
          <li
            key={start + offset}
            aria-posinset={start + offset + 1}
            aria-setsize={moves.length}
            className={start + offset < cursor ? 'done' : ''}
          >
            {move}
          </li>
        ))}
      </ol>
    </div>
  );
});
