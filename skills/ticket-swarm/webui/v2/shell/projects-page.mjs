import { render } from '../views/projects/projects.mjs';
import { applyTheme } from './theme.mjs';

applyTheme();
render(document.querySelector('#projects'), null, null);
