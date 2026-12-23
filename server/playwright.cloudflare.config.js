import base from './playwright.workflow.config.js';
const url='http://127.0.0.1:3112';
export default {...base,testIgnore:[],testMatch:['invitation-links.spec.js','order-workflow.spec.js','cloudflare.spec.js'],
  webServer:{command:'npm run cloudflare:test-server',url:url+'/health',timeout:90000,reuseExistingServer:true},
  use:{...base.use,baseURL:url}};
