import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import Workspace from './Workspace';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {document.body.hasAttribute('data-cloud') ? <Workspace /> : <App />}
  </React.StrictMode>
);
