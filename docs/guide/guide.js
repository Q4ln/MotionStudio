// All searches run locally. Share only the canonical chapter URL, never a user's query.
function initMotionGuide(prefix = "#") {
  const home = document.querySelector('.guide-tools .home');
  const canonical = new URL(home.href);
  const topics = [...document.querySelectorAll('article:not(#cover)')];
  const aliases = {
    start: '安装 下载安装 便携版 新手 入门 向导',
    connect: 'HidHide HIDMaestro usbip-win2 驱动 安装 连接不到手柄 双输入',
    mapping: '组合键 连按 按键映射 一键多用 改键',
    actions: '按键循环 录入游戏动作 多键 输出 轮流切换',
    gamepad: '虚拟手柄 手柄映射 混合输出 Xbox',
    gyro: '陀螺仪 体感瞄准 gyro 灵敏度',
    stabilization: '手抖 抖动 oneeuro ClickGate 滤波 平滑 抗抖',
    stick: '四向内圈 摇杆死区 摇杆外圈 WASD 奔跑',
    triggers: '半程 全程 轻拉 全拉 扳机',
    flick: 'FlickStick 拨动 转身 扫动',
    calibration: 'RWS 视角校准 360度',
    curve: '线性补偿 贝塞尔 分段曲线 游戏内曲线校准',
    layers: '开镜 配置层 自动切换 灵敏度切换',
    dualsense: 'DS5 PS5 蓝牙 震动 触觉 触摸板 飞智 八爪鱼6Pro 86p',
    share: '分享键位图 动作速查图 手柄分布图 分享分布图 导出配置 导入配置 配置码 分享码 短码 我的分享 撤销分享 滤波器',
    plugins: '训练场 OBS 实验室 直播 录屏',
    troubleshooting: '断触 卡顿 故障 诊断日志 无法启动'
  };
  const notice = document.querySelector('.share-status');
  let dismiss;
  async function share(id) {
    const link = new URL('#guide/' + id, canonical).href;
    try {
      await navigator.clipboard.writeText(link);
      notice.textContent = '已复制本节链接';
      notice.hidden = false;
      clearTimeout(dismiss);
      dismiss = setTimeout(() => { notice.hidden = true; }, 2200);
    } catch {
      window.prompt('请复制本节链接', link);
    }
  }

  const normalize = s => s.normalize('NFKC').toLowerCase().replace(/[\s·、/。_-]+/g, '');
  const records = topics.map((topic, i) => {
    const title = topic.querySelector('h2').textContent;
    const text = normalize(topic.textContent);
    const name = document.querySelector('nav a[href="#' + topic.id + '"]').textContent;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'copy-section';
    button.textContent = '复制本节链接';
    button.setAttribute('aria-label', '复制本节链接 · ' + title);
    button.addEventListener('click', () => share(topic.id));
    topic.querySelector('header').append(button);
    return { topic, title, text, name, i, key:normalize(name + title), tags:normalize(aliases[topic.id] || '') };
  });

  // In the website, chapter links stay on the homepage, including the table of contents.
  if (prefix !== '#') {
    for (const anchor of document.querySelectorAll('a[href^="#"]')) {
      anchor.href = prefix + anchor.hash.slice(1);
    }
    home.href = '#main';
  }

  // Keep older offline bookmarks working as chapter order changes.
  const oldHash = /^#p(\d+)$/.exec(location.hash);
  if (oldHash && records[Number(oldHash[1])-1]) location.replace('#' + records[Number(oldHash[1])-1].topic.id);

  const input = document.querySelector('#search');
  const matches = document.querySelector('#matches');
  const count = document.querySelector('#count');
  const close = () => { matches.hidden = true; };
  function search() {
    const words = input.value.trim().split(/\s+/).map(normalize).filter(Boolean);
    if (!words.length) { count.textContent = ''; close(); return; }
    const results = [];
    for (const record of records) {
      const ranks = words.map(q => record.key.includes(q) ? 4 : record.tags.includes(q) ? 3 : record.text.includes(q) ? 1 : 0);
      if (ranks.every(Boolean)) results.push({record,score:ranks.reduce((a,b) => a+b,0)});
    }
    matches.replaceChildren();
    count.textContent = '找到 ' + results.length + ' 个章节';
    if (!results.length) matches.textContent = '没有匹配的章节，试试「体感」「扳机」或「配置」。';
    results.sort((a,b) => b.score - a.score || a.record.i - b.record.i);
    for (const {record} of results) {
      const link = document.createElement('a');
      link.href = prefix + record.topic.id;
      const label = document.createElement('b');
      label.textContent = record.name.slice(0,2) + '　' + record.name.slice(2);
      const description = document.createElement('span');
      description.textContent = record.title;
      link.append(label, description);
      link.addEventListener('click', () => {
        close();
        input.value = '';
        record.topic.tabIndex = -1;
        record.topic.focus({preventScroll:true});
      });
      matches.append(link);
    }
    matches.hidden = false;
    matches.scrollTop = 0;
  }
  input.addEventListener('input', search);
  input.addEventListener('focus', search);
  input.addEventListener('click', search);
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.search')) close(); });
  document.addEventListener('focusin', e => { if (!e.target.closest('.search')) close(); });
  document.addEventListener('keydown', e => {
    if (!input.isConnected || e.isComposing || document.querySelector('dialog[open]')) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      input.select();
      input.focus();
      return;
    }
    if (matches.hidden) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      input.focus();
      close();
    } else if (e.key === 'Enter' && e.target === input) {
      e.preventDefault();
      matches.querySelector('a')?.click();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.target === input ? matches.firstElementChild :
        e.key === 'ArrowDown' ? e.target.nextElementSibling : e.target.previousElementSibling;
      (next || input).focus();
    }
  });

  const lightbox=document.querySelector('dialog'),stage=lightbox.querySelector('section');
  for(const btn of document.querySelectorAll('.zoom')){
    btn.addEventListener('click',()=>{
      const copy=btn.cloneNode(true);
      copy.setAttribute('aria-label','关闭大图');
      stage.replaceChildren(copy);
      lightbox.showModal();
      stage.scrollTo(0,0);
    });
  }
  lightbox.onclick=()=>lightbox.close();
  lightbox.onclose=()=>stage.replaceChildren();
  const meter=document.querySelector('#travel');
  meter.oninput=()=>{
   const v=Number(meter.value);
   document.querySelector('#readout').textContent=v+'%　'+(v<=12?'中心死区':v<=40?'内圈':v<85?'普通区域':'外圈 · 冲刺');
  };
  const tap=document.querySelector('#tap'),result=document.querySelector('#result');
  let started=null,hold;
  function begin(){
   if(started!==null)return;
   started=performance.now();
   tap.classList.add('down');
   result.textContent='按住中…';
   hold=setTimeout(()=>{result.textContent='长按 → F → 交互'},500);
  }
  function finish(cancelled=false){
   if(started===null)return;
   clearTimeout(hold);
   tap.classList.remove('down');
   result.textContent=cancelled?'操作取消，请再试一次':performance.now()-started>=500?'长按 → F → 交互':'短按 → 空格 → 跳跃';
   started=null;
  }
  tap.onpointerdown=e=>{if(e.button===0&&e.isPrimary){tap.setPointerCapture(e.pointerId);begin()}};
  tap.onpointerup=e=>{if(e.isPrimary)finish()};
  tap.onpointercancel=()=>finish(true);
  tap.oncontextmenu=e=>e.preventDefault();
  tap.onkeydown=e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();begin()}};
  tap.onkeyup=e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();finish()}};
  tap.onblur=()=>finish(true);
  window.addEventListener('blur',()=>finish(true));
  const chapters=[...document.querySelectorAll('article')],links=[...document.querySelectorAll('nav a')];
  function highlight(){
   if(!meter.isConnected)return;
   const n=chapters.findLastIndex(a=>a.getBoundingClientRect().top<=innerHeight*.37);
   links.forEach((a,i)=>a.classList.toggle('on',n===i));
  }
  addEventListener('scroll',highlight,{passive:true});highlight();
}

if (document.querySelector(".guide-tools")) initMotionGuide();
