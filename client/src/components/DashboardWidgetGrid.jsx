import GridLayout, { useContainerWidth, verticalCompactor } from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import { WIDGETS } from '../dashboardLayout.js';

export default function DashboardWidgetGrid({ layout, widgets, selectedWidget, onLayoutChange, onSelect, onRemove }) {
  const { width, containerRef, mounted } = useContainerWidth({ initialWidth: 1200 });
  const gridLayout = layout.map((item) => ({
    i: item.id,
    x: item.x,
    y: item.y,
    w: item.w,
    h: item.h,
    minW: 2,
    minH: 3,
    maxW: 12,
    maxH: 80,
  }));
  const acceptLayout = (next) => {
    onLayoutChange(next.map(({ i, x, y, w, h }) => ({ i, x, y, w, h })));
  };

  return <div ref={containerRef} className="dashboard-rgl-container">
    {mounted && <GridLayout
      width={width}
      layout={gridLayout}
      gridConfig={{ cols: 12, rowHeight: 24, margin: [8, 0], containerPadding: [0, 0] }}
      dragConfig={{ enabled: true, threshold: 3, cancel: 'a, button, input, select' }}
      resizeConfig={{ enabled: true, handles: ['w', 'e', 'n', 's'] }}
      compactor={verticalCompactor}
      className="dashboard-rgl-grid"
      onLayoutChange={acceptLayout}
    >
      {layout.map((item) => <div key={item.id} data-dashboard-widget={item.id}
        className={`dashboard-widget dashboard-rgl-widget ${selectedWidget === item.id ? 'dashboard-rgl-widget-selected' : ''}`}
        onPointerDown={() => onSelect(item.id)}>
        <div className="widget-content"><div className="widget-natural-content">{widgets[item.id]}</div></div>
        <div className="widget-edit-tools">
          <span>{WIDGETS[item.id]?.title || item.id}</span>
          <button type="button" aria-label={`Remove ${item.id} widget`} onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => { event.stopPropagation(); onRemove(item.id); }}>×</button>
        </div>
      </div>)}
    </GridLayout>}
  </div>;
}
