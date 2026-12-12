import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import {FloatingBindings} from './studio/FloatingBindings';
import './style.css';
import {OverlayWindow} from './studio/OverlayWindow';
const content = '__MS_QUICK__' in window ? <OverlayWindow view={window.__MS_QUICK__==='map'?'map':'tune'}/>
  : '__MOTION_CONTROLLER_OVERLAY__' in window ? <OverlayWindow view="desktop"/>
  : '__MOTION_BINDING_WINDOW__' in window ? <FloatingBindings /> : <App />;
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode>{content}</React.StrictMode>);
