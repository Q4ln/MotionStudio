import {createRoot} from 'react-dom/client';
import {OverlayWindow} from './studio/OverlayWindow';
import './styles/tokens.css';
import './styles/base.css';

createRoot(document.getElementById('obs-root')!).render(<OverlayWindow view="obs"/>);
