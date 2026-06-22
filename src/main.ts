import { startApp } from './ui/App';

const root = document.getElementById('app');
if (!root) throw new Error('#app element not found');

startApp(root).catch(err => {
  root.textContent = `Fatal error: ${err}`;
  console.error(err);
});
