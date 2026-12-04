import floatingIcon from '../../assets/floating.png';
import { NotebookPen } from 'lucide-react';
import { createRoot } from 'react-dom/client';
import type { DesktopAPI, FloatingDragPhase } from '../shared';
import type { ThemeId } from '../themes';
import { Capture } from './Capture';
import { Workspace } from './Workspace';
import './styles.css';
import './themes.css';

declare global {
  interface Window {
    desktop: DesktopAPI;
    appearance: {
      theme: ThemeId;
      onThemeChanged(callback: (theme: ThemeId) => void): void;
    };
    floatingButton: {
      click(clickCount: number): void;
      drag(phase: FloatingDragPhase): void;
      onDocked(callback: (docked: boolean) => void): void;
    };
  }
}

const applyTheme = (theme: ThemeId) => { document.documentElement.dataset.theme = theme; };
applyTheme(window.appearance.theme);
window.appearance.onThemeChanged(applyTheme);

const root = createRoot(document.getElementById('root')!);
switch (window.location.hash) {
  case '#floating':
    document.documentElement.classList.add('floating-page');
    window.floatingButton.onDocked((docked) => document.documentElement.classList.toggle('floating-docked', docked));
    root.render(<button
      className="floating-capture"
      type="button"
      title="可拖动 · 单击打开速记 · 双击恢复拾记"
      aria-label="打开速记"
      onClick={(event) => window.floatingButton.click(event.detail)}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        window.floatingButton.drag('start');
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) window.floatingButton.drag('move');
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) window.floatingButton.drag('end');
      }}
      onLostPointerCapture={() => window.floatingButton.drag('cancel')}
    >
      <img src={floatingIcon} alt="" width={48} height={48} draggable={false} />
      <NotebookPen size={15} strokeWidth={2} aria-hidden="true" />
    </button>);
    break;
  case '#capture':
    document.body.classList.add('capture-page');
    root.render(<Capture />);
    break;
  default:
    root.render(<Workspace />);
}
