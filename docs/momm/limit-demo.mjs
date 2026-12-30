// A browser-only example. No submitted code, network calls or stored answers.
export function checkLimit(fixed) {
  const allows = fixed ? n => n <= 100 : n => n < 100;
  return [[99,true],[100,true],[101,false]].map(([value,expected]) => ({
    value, expected, actual:allows(value)
  }));
}

export function mountDemo(root) {
  const action=root.querySelector('button');
  const tests=root.querySelectorAll('[data-limit]');
  const status=root.querySelector('[role=status]');
  const operator=root.querySelector('[data-operator]');
  const detail=root.querySelector('[data-detail]');
  const score=root.querySelector('[data-score]');
  if(!action || !status || !detail || !score || !operator || tests.length!==3) return;
  let isFixed=false;
  function render(fixed) {
    isFixed=fixed;
    let passed=0;
    checkLimit(fixed).forEach(({expected,actual,value},i)=>{
      const ok=expected===actual;
      if(ok) passed++;
      tests[i].dataset.pass=String(ok);
      tests[i].textContent=(ok?'✓ ':'✕ ')+value+' · '+(actual?'allow':'block');
    });
    operator.textContent=fixed?'<=':'<';
    action.textContent=fixed?'↺ Reset example':'Try the fix →';
    detail.textContent=fixed?'100 is allowed. 101 is still blocked.':'The rule allows 100, but the code blocks it.';
    status.textContent=passed+'/3 passed. '+detail.textContent;
    score.textContent=passed+'/3 passed';
    root.dataset.fixed=String(fixed);
  }
  render(false);
  action.hidden=false;
  action.addEventListener('click',()=>render(!isFixed));
}
if(typeof document!=='undefined'){
  const toggle=document.querySelector('.nav-toggle');
  const nav=document.getElementById('overview-nav');
  if(toggle && nav) {
    const compact=matchMedia('(max-width:880px)');
    function menu(open){
      toggle.hidden=!compact.matches;
      toggle.setAttribute('aria-expanded',String(open));
      nav.hidden=compact.matches&&!open;
    }
    const resize=()=>menu(false);
    if(compact.addEventListener) compact.addEventListener('change',resize);
    else compact.addListener(resize);
    menu(false);
    nav.addEventListener('click',e=>{if(e.target.closest('a'))menu(false)});
    toggle.addEventListener('click',()=>menu(nav.hidden));
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape' && compact.matches && !nav.hidden){
        menu(false);
        toggle.focus();
      }
    });
  }
  document.querySelectorAll('[data-limit-demo]').forEach(mountDemo);
}
