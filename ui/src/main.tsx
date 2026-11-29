import React from 'react';
import { createRoot } from 'react-dom/client';
import { FileRouter } from './ui-controls';
import { App } from './App';
import './style.css';
import './sikka.css';

createRoot(document.getElementById('root')!).render(<FileRouter><App /></FileRouter>);

