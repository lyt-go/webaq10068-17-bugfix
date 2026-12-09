import { renderBulletin } from './bulletin.js';
import { initFaultReporter, reportFault } from './src/fault/reporter.ts';

initFaultReporter('briefing');

// 简报测试故障：从本文件真实位置抛出，供值班流程核对旧版本页面的故障定位。
function explodeForTest() {
  throw new Error('现场简报测试故障');
}
window.__submitTestFault = async () => {
  try {
    explodeForTest();
  } catch (error) {
    await reportFault('briefing', error);
  }
};

const draft = document.querySelector('#draft');
const article = document.querySelector('#published');
draft.value = localStorage.getItem('field-bulletin') ?? '<p>北岭步道开放</p>';
renderBulletin(article, draft.value);
document.querySelector('#save').addEventListener('click', () => {
  localStorage.setItem('field-bulletin', draft.value);
  renderBulletin(article, draft.value);
});
