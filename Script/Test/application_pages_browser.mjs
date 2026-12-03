import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startServer } from '../../Server/src/bootstrap/container.ts'
import { loadConfig } from '../../Server/src/bootstrap/config.ts'
import { pluginBrowserHarness } from './plugin-browser-harness.mjs'
import { isolatedBrowser, until } from './browser-cdp.mjs'
import { pluginNativeBrowser } from './plugin-native-browser.mjs'

const root=await mkdtemp(path.join(tmpdir(),'eden-application-pages-'))
const evidence=fileURLToPath(new URL('../../../.run/logs/',import.meta.url)),checks=[],boot={}
const native = process.env.EDEN_APPLICATION_PAGES_ELECTRON === '1'
const report = native ? 'application-pages-electron' : 'application-pages-browser'
let web,host,browser
try {
  web=await pluginBrowserHarness(()=>boot,{applicationPages:true,cacheDir:path.join(root,'node_modules','.vite')})
  const config=loadConfig({EDEN_AGENT_DATA_ROOT:path.join(root,'data'),EDEN_AGENT_PORT:'0',EDEN_AGENT_ALLOWED_ORIGINS:web.origin},root)
  host=await startServer(config);host.permissions.setMode('full_access')
  const session=host.sessions.repository.create('整页布局验收',[],null)
  Object.assign(boot,{token:config.token,baseUrl:`http://127.0.0.1:${host.port}`,workspaceId:config.workspaceId,sessionId:session.id})
  browser=native?await pluginNativeBrowser(path.join(root,'native'),web.url,{offscreen:true}):await isolatedBrowser(path.join(root,'browser'))
  if(!native)await browser.command('Page.navigate',{url:web.url})
  await until(()=>browser.evaluate('Boolean(document.querySelector("textarea[aria-label=布局验收草稿]"))'))
  await browser.evaluate('void (window.__activityRail=document.querySelector("[aria-label=主导航]"))')
  await browser.command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]})
  const waitForMotionEnd = () => until(() => browser.evaluate(`(() => {
    const scope = document.querySelector('[data-navigation-page]');
    return !scope.hasAttribute('data-navigation-reveal');
  })()`))
  const measureTransition = async (action, {returnWhileMoving=false, pauseAtStart=false} = {}) => {
    const animation = await browser.evaluate(`(async()=>{
      const scope=document.querySelector('[data-navigation-page]');
      const rail=window.__activityRail;
      const railBounds=rail.getBoundingClientRect();
      let trigger;
      const original=scope.dataset.navigationPage;
      let prepared;
      ${action};
      for(let frame=0;frame<30;frame++){
        await new Promise(requestAnimationFrame);
        const preparing=scope.querySelector('[data-page-layer-state=preparing]');
        if(preparing && scope.dataset.navigationPage===original && preparing.inert &&
          preparing.getBoundingClientRect().width===scope.clientWidth && getComputedStyle(preparing).visibility==='hidden'){
          prepared=preparing;
        }
        const layer=scope.querySelector('[data-page-layer-state=revealing]');
        const reveal=scope.getAnimations({subtree:true}).find(animation=>animation.animationName==='application-page-reveal');
        if(!reveal||!layer)continue;
        const style=getComputedStyle(scope);
        const page=scope.querySelector('[data-application-page], [data-application-workbench]:not([hidden])');
        const bounds=scope.getBoundingClientRect();
        const rect=page?.getBoundingClientRect();
        const titlebar=scope.closest('.workbench-shell').querySelector('.workbench-titlebar');
        const titlebarBounds=titlebar.getBoundingClientRect();
        const x=parseFloat(style.getPropertyValue('--page-reveal-x')), y=parseFloat(style.getPropertyValue('--page-reveal-y'));
        const end=parseFloat(style.getPropertyValue('--page-reveal-end'));
        const expectedX=trigger ? Math.max(0,Math.min(bounds.width,trigger.x-bounds.left)) : bounds.width/2;
        const expectedY=trigger ? Math.max(0,Math.min(bounds.height,trigger.y-bounds.top)) : bounds.height/2;
        const time=reveal.currentTime;
        reveal.pause();
        reveal.currentTime=0;
        const mask=getComputedStyle(layer);
        const startRadius=parseFloat(mask.getPropertyValue('--page-reveal-radius'));
        reveal.currentTime=50;
        const firstRadius=parseFloat(mask.getPropertyValue('--page-reveal-radius'));
        reveal.currentTime=150;
        const middleRadius=parseFloat(mask.getPropertyValue('--page-reveal-radius'));
        const maskImage=mask.maskImage;
        reveal.currentTime=time;
        if(startRadius!==0 || !(firstRadius>end*0.25 && firstRadius<middleRadius && middleRadius<end) || !maskImage.startsWith('radial-gradient(')){
          throw new Error('Expected prompt radial reveal: '+JSON.stringify({startRadius,firstRadius,middleRadius,end,maskImage,frames:reveal.effect.getKeyframes()}));
        }
        const result={
          duration:reveal.effect.getTiming().duration,
          revealedPreparedLayer:layer===prepared,
          preservedOutgoing:!!scope.querySelector('[data-page-layer-state=outgoing][inert]:not([hidden])'),
          matchesTrigger:Math.abs(x-expectedX)<0.01 && Math.abs(y-expectedY)<0.01,
          reachesCorners:end===Math.ceil(Math.hypot(Math.max(x,bounds.width-x),Math.max(y,bounds.height-y)))+22,
          fillsContent:['x','y','width','height'].every(key=>rect?.[key]===bounds[key]) && Number(style.opacity)===1,
          stableTitlebar:titlebarBounds.y===0 && titlebarBounds.bottom===bounds.y &&
            titlebar.contains(document.elementFromPoint(titlebarBounds.width/2,titlebarBounds.height/2)),
          stableActivityRail:document.querySelectorAll('[aria-label=主导航]').length===1 &&
            document.querySelector('[aria-label=主导航]')===rail && railBounds.width===64 &&
            railBounds.right===bounds.x && railBounds.y===bounds.y && railBounds.bottom===bounds.bottom &&
            rail.contains(document.elementFromPoint(railBounds.width/2,railBounds.y+24)) &&
            !rail.closest('[data-navigation-page], [inert]') &&
            rail.querySelector('[aria-current=true]')?.getAttribute('aria-label') ===
              ({chat:'会话', selfAwake:'自醒', memo:'备忘'})[scope.dataset.navigationPage],
        };
        if(${returnWhileMoving}){
          const button=page.querySelector('[aria-label=返回聊天]');
          const buttonRect=button.getBoundingClientRect();
          if(!button.contains(document.elementFromPoint(buttonRect.x+buttonRect.width/2,buttonRect.y+buttonRect.height/2)))
            throw new Error('Page transition blocks the back button');
          button.click();
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          result.completedReturn=scope.dataset.navigationPage==='chat' &&
            !scope.getAnimations({subtree:true}).includes(reveal) && !scope.style.getPropertyValue('--page-reveal-end');
        }
        if(${pauseAtStart})reveal.currentTime=0;
        else if(!${returnWhileMoving})reveal.play();
        return result;
      }
      return null;
    })()`)
    assert.deepEqual(animation,{
      duration:300,matchesTrigger:true,reachesCorners:true,fillsContent:true,stableTitlebar:true,stableActivityRail:true,
      revealedPreparedLayer:true,preservedOutgoing:true,
      ...(returnWhileMoving ? {completedReturn:true} : {}),
    })
  }
  async function openCommands() {
    await browser.evaluate('document.querySelector("[aria-label=打开工作台命令]").click()')
    await until(()=>browser.evaluate('Boolean(document.querySelector("[aria-label=工作台命令][open]"))'))
  }
  async function command(title) {
    await openCommands()
    await browser.evaluate(`Array.from(document.querySelectorAll('[role=option]')).find(element=>element.querySelector('span')?.textContent===${JSON.stringify(title)}).click()`)
  }
  await command('向右拆分编辑组')
  await browser.evaluate('window.__draftNode=document.querySelector("textarea[aria-label=布局验收草稿]");window.__draftNode.focus()')
  await browser.command('Input.insertText',{text:'尚未保存的聊天草稿'})
  const before=await browser.evaluate('JSON.stringify(window.__applicationWorkbench)')
  checks.push('预先建立聊天分屏及未保存草稿')
  const captureBackdrop = async () => (await browser.command('Page.captureScreenshot',{
    format:'png',captureBeyondViewport:false,clip:{x:1110,y:420,width:90,height:70,scale:1},
  })).data
  const beforeReveal = native ? null : await captureBackdrop()
  await measureTransition(`{
    const button=document.querySelector('[aria-label=主导航] [aria-label=自醒]');
    const rect=button.getBoundingClientRect();
    trigger={x:Math.round(rect.left+7),y:Math.round(rect.top+9)};
    button.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1,clientX:trigger.x,clientY:trigger.y}));
  }`, {pauseAtStart:Boolean(beforeReveal)})
  if(beforeReveal){
    const firstFrame=await captureBackdrop()
    const difference=await browser.evaluate(`(async()=>{
      const read=async data=>{
        const image=new Image(); image.src='data:image/png;base64,'+data; await image.decode();
        const canvas=document.createElement('canvas'); canvas.width=image.width; canvas.height=image.height;
        const ctx=canvas.getContext('2d'); ctx.drawImage(image,0,0);
        return ctx.getImageData(0,0,canvas.width,canvas.height).data;
      };
      const [before, first]=await Promise.all([read(${JSON.stringify(beforeReveal)}),read(${JSON.stringify(firstFrame)})]);
      return before.reduce((sum,value,index)=>sum+Math.abs(value-first[index]),0)/before.length;
    })()`)
    await browser.evaluate(`document.querySelector('[data-navigation-page]').getAnimations({subtree:true})
      .find(animation=>animation.animationName==='application-page-reveal')?.play()`)
    assert.ok(difference<2, `Backdrop changed before the reveal started (pixel difference ${difference.toFixed(1)})`)
    checks.push('逐帧比对揭幕前和首帧，底层旧页保留原壁纸')
  }
  await until(()=>browser.evaluate('Boolean(document.querySelector("[data-application-page=selfAwake] h1"))'))
  await until(()=>browser.evaluate(`(()=>{
    const scope=document.querySelector('[data-navigation-page]'), bounds=scope.getBoundingClientRect();
    const page=scope.querySelector('[data-application-page=selfAwake] .theme-page').getBoundingClientRect();
    return bounds.height>0 && ['x','y','width','height'].every(key=>Math.abs(page[key]-bounds[key])<1);
  })()`))
  await waitForMotionEnd()
  assert.equal(await browser.evaluate('document.querySelector(".workbench-content").querySelectorAll("[data-page-layer-state=outgoing]").length'),0)
  assert.equal(await browser.evaluate('document.querySelector("[data-application-workbench]").hidden && document.querySelector("[data-application-workbench]").inert'),true)
  assert.equal(await browser.evaluate('document.querySelector("[data-application-page=selfAwake]").closest(".workbench-surface")===null'),true)
  assert.equal(await browser.evaluate('window.__applicationWorkbench.tabs.some(tab=>tab.page==="selfAwake")'),false)
  checks.push('真实自醒页面占满内容区，编辑器隐藏且不可交互，不创建可拆分标签')
  await browser.command('Input.dispatchKeyEvent',{type:'keyDown',key:'\\',code:'Backslash',modifiers:2})
  await browser.command('Input.dispatchKeyEvent',{type:'keyUp',key:'\\',code:'Backslash',modifiers:2})
  assert.equal(await browser.evaluate('JSON.stringify(window.__applicationWorkbench)'),before)
  checks.push('应用页面显示期间，工作台快捷键不能修改后台布局')
  await waitForMotionEnd()
  await measureTransition(`{
    const button=document.querySelector('[data-application-page] [aria-label=返回聊天]');
    const rect=button.getBoundingClientRect();
    if(!button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)))
      throw new Error('Page transition blocks the back button');
    trigger={x:rect.left+rect.width/2,y:rect.top+rect.height/2};
    button.click();
  }`)
  await until(()=>browser.evaluate('!document.querySelector("[data-application-workbench]").hidden'))
  assert.equal(await browser.evaluate('document.querySelector("textarea[aria-label=布局验收草稿]")===window.__draftNode'),true)
  assert.equal(await browser.evaluate('window.__draftNode.value'),'尚未保存的聊天草稿')
  assert.equal(await browser.evaluate('JSON.stringify(window.__applicationWorkbench)'),before)
  checks.push('返回聊天保留同一编辑器实例、未保存草稿及原分屏布局')
  await waitForMotionEnd()
  await measureTransition('window.__navigateApplicationPage("selfAwake"); window.__navigateApplicationPage("memo")')
  assert.equal(await browser.evaluate('document.querySelector("[data-navigation-page]").dataset.navigationPage'), 'memo')
  await waitForMotionEnd()
  await measureTransition('window.__navigateApplicationPage("selfAwake")', {returnWhileMoving:true})
  await browser.command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  const reducedTarget = await browser.evaluate(`document.querySelector('[data-navigation-page]').dataset.navigationPage==='chat' ? 'memo' : 'chat'`)
  assert.equal(await browser.evaluate(`(async()=>{
    const target=${JSON.stringify(reducedTarget)};
    window.__navigateApplicationPage(target);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const scope=document.querySelector('[data-navigation-page]');
    return scope.dataset.navigationPage===target && !scope.style.getPropertyValue('--page-reveal-end') &&
      !scope.getAnimations({subtree:true}).some(animation=>animation.animationName?.startsWith('application-page-'));
  })()`),true)
  checks.push('鼠标触点、按钮中心和内容区中心均可触发圆形揭幕，顶栏保持稳定可操作')
  checks.push('捕获前合并请求，展开中返回同一帧清理旧遮罩，减少动态效果时直接切换')
  await browser.command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]})
  await browser.evaluate(`window.__navigateApplicationPage('chat', false)`)
  await until(()=>browser.evaluate('!document.querySelector("[data-application-workbench]").hidden'))
  await measureTransition(`{
    Object.defineProperty(document.querySelector('[data-navigation-page]'), 'startViewTransition', {configurable:true,value:undefined});
    window.__navigateApplicationPage('memo');
  }`)
  await browser.evaluate(`window.__navigateApplicationPage('chat', false)`)
  await until(()=>browser.evaluate('!document.querySelector("[data-application-workbench]").hidden'))
  checks.push('隐藏新页完成布局后以同一元素覆盖旧页，退场后清理旧页，无需浏览器快照接口')
  const readiness = await browser.evaluate(`(async()=>{
    const scope=document.querySelector('[data-navigation-page]');
    const frames=()=>new Promise(requestAnimationFrame);
    const run=async settleAfter=>{
      const marker=document.createElement('span');
      marker.setAttribute('aria-busy','true');
      marker.style.cssText='position:absolute;width:1px;height:1px';
      let preparedAt, showedOld;
      const observer=new MutationObserver(()=>{
        const layer=scope.querySelector('[data-page-layer-state=preparing]');
        if(!layer||preparedAt!==undefined)return;
        preparedAt=performance.now();
        showedOld=scope.dataset.navigationPage==='chat' && !scope.querySelector('[data-page-layer=chat]').hidden;
        layer.appendChild(marker);
        if(settleAfter!==null)setTimeout(()=>marker.remove(),settleAfter);
      });
      observer.observe(scope,{childList:true,subtree:true,attributes:true});
      window.__navigateApplicationPage('memo');
      for(let frame=0;frame<50&&scope.dataset.navigationPage!=='memo';frame++)await frames();
      const result={showedOld,elapsed:performance.now()-preparedAt,pendingAtReveal:marker.isConnected,route:scope.dataset.navigationPage};
      observer.disconnect();
      marker.remove();
      window.__navigateApplicationPage('chat',false);
      await frames();
      await frames();
      return result;
    };
    return {fast:await run(70),slow:await run(null)};
  })()`)
  assert.ok(readiness.fast.showedOld && readiness.fast.route==='memo' &&
    !readiness.fast.pendingAtReveal && readiness.fast.elapsed>=65,JSON.stringify(readiness))
  assert.ok(readiness.slow.showedOld && readiness.slow.route==='memo' &&
    readiness.slow.pendingAtReveal && readiness.slow.elapsed>=120 && readiness.slow.elapsed<650,JSON.stringify(readiness))
  checks.push('新页等待短请求完成后开播，慢请求超过准备上限时用已有布局开播')
  await openCommands()
  await browser.command('Input.insertText',{text:'打开：自醒'})
  await until(()=>browser.evaluate('document.querySelectorAll("[aria-label=命令结果] [role=option]").length===1'))
  await measureTransition(`{
    const input=document.querySelector('[aria-label=搜索命令和页面]');
    const rect=input.getBoundingClientRect();
    trigger={x:rect.left+rect.width/2,y:rect.top+rect.height/2};
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  }`)
  await until(()=>browser.evaluate('Boolean(document.querySelector("[data-application-page=selfAwake] h1"))'))
  assert.equal(await browser.evaluate('JSON.stringify(window.__applicationWorkbench)'),before)
  checks.push('命令面板按 Enter 时从焦点入口展开，不向工作台插入文档')
  await mkdir(evidence,{recursive:true})
  if(!native)await writeFile(path.join(evidence,report+'.png'),Buffer.from((await browser.command('Page.captureScreenshot')).data,'base64'))
  await browser.command('Emulation.setDeviceMetricsOverride',{width:800,height:600,deviceScaleFactor:1,mobile:false})
  await until(()=>browser.evaluate('document.querySelector("[data-application-page]").getBoundingClientRect().width===736'))
  await waitForMotionEnd()
  await measureTransition(`{
    const button=window.__activityRail.querySelector('[aria-label=备忘]');
    const rect=button.getBoundingClientRect();
    trigger={x:rect.left+rect.width/2,y:rect.top+rect.height/2};
    button.focus();
    button.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    button.click();
  }`)
  await waitForMotionEnd()
  assert.equal(await browser.evaluate('document.activeElement===window.__activityRail.querySelector("[aria-label=备忘]")'),true)
  checks.push('窄窗口应用页铺满右侧，切页时左侧主导航实例、位置、命中区域及键盘焦点稳定')
  await browser.evaluate(`(()=>{const key=Object.keys(localStorage).find(key=>key.startsWith('eden.workbench:'));const state=JSON.parse(localStorage.getItem(key));state.tabs.push({id:'page:selfAwake',kind:'page',page:'selfAwake',title:'自醒',group:'panel'});state.active.panel='page:selfAwake';localStorage.setItem(key,JSON.stringify(state));})()`)
  await browser.evaluate('window.__awaitingApplicationReload=true')
  await browser.command('Page.reload')
  await until(()=>browser.evaluate('!window.__awaitingApplicationReload && Boolean(window.__applicationWorkbench?.tabs.some(tab=>tab.kind==="chat"))'))
  assert.equal(await browser.evaluate('window.__applicationWorkbench.tabs.some(tab=>tab.page==="selfAwake")'),false)
  assert.deepEqual(await browser.evaluate('window.__applicationWorkbench.layout'),JSON.parse(before).layout)
  checks.push('重新加载时清理旧版误存的自醒标签，同时保留原聊天分屏')
  assert.deepEqual(browser.errors,[])
  const result={passed:true,nativeElectron:native,checks,browserExceptions:browser.errors,data:'Temporary database/profile; production SelfAwakePage, MemoPage, application navigation, workbench hook and renderer; fixture draft editor only'}
  await writeFile(path.join(evidence,report+'.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result))
} catch(error) {
  await mkdir(evidence,{recursive:true})
  await writeFile(path.join(evidence,report+'.json'),JSON.stringify({passed:false,checks,error:String(error),browserExceptions:browser?.errors},null,2));throw error
} finally {
  await browser?.close();await web?.close();await host?.close()
  assert.equal(path.dirname(root),tmpdir());assert.ok(path.basename(root).startsWith('eden-application-pages-'))
  await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100})
}
