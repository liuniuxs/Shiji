import floatingIcon from '../../assets/floating.png';
import { createRoot } from 'react-dom/client';
import type { DesktopAPI } from '../shared';
import { Capture } from './Capture';
import { Workspace } from './Workspace';
import './styles.css';

declare global {
  interface Window {
    desktop: DesktopAPI;
    clickFloatingButton(clickCount: number): void;
  }
}

const root = createRoot(document.getElementById('root')!);
switch (window.location.hash) {
  case '#floating':
    document.documentElement.classList.add('floating-page');
    root.render(<button className="floating-capture" type="button" title="单击打开速记，双击恢复拾记" aria-label="打开速记" onClick={(event) => window.clickFloatingButton(event.detail)}>
      <img src={floatingIcon} alt="" width={48} height={48} draggable={false} />
    </button>);
    break;
  case '#capture':
    document.body.classList.add('capture-page');
    root.render(<Capture />);
    break;
  default:
    root.render(<Workspace />);
}
