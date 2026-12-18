'use client';
import { useEffect, useRef, useState } from 'react';
export default function Demo(){
  const view=useRef<HTMLDivElement>(null);
  const [expanded,setExpanded]=useState(false);
  useEffect(()=>{
    function sync(){setExpanded(document.fullscreenElement === view.current);}
    function escape(e:KeyboardEvent){if(e.key==='Escape')setExpanded(false);}
    document.addEventListener('fullscreenchange',sync);
    document.addEventListener('keydown',escape);
    return ()=>{document.removeEventListener('fullscreenchange',sync);document.removeEventListener('keydown',escape);};
  },[]);
  return <>
    <h1>Monad Tools</h1><p>Interactive demo in Russian. All data and operations are simulated in this browser.</p>
    <div ref={view} className={'op-demo'+(expanded?' expanded':'')}>
      <div className="op-actions"><span className="op-label">Demo · RU</span>
        <button onClick={async()=>{
          if(document.fullscreenElement) await document.exitFullscreen();
          else if(expanded) setExpanded(false);
          else try {await view.current!.requestFullscreen();} catch {setExpanded(true);}
        }}>{expanded?'Exit full screen':'Full screen ⛶'}</button>
      </div>
      <iframe title="Monad Tools demo" lang="ru" src="/monad-tools-demo.html" sandbox="allow-scripts" referrerPolicy="no-referrer"/>
    </div>
  </>;
}
