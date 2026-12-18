'use client';
import { useEffect, useRef, useState } from 'react';
import { attachDemoLanguage } from './demo-language';

export default function Demo(){
  const demoRef = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const frame = demoRef.current;
    if (frame) return attachDemoLanguage(frame);
  }, []);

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
    <h1>Monad Tools</h1><p>Try Monad Tools in English or Russian. All data and operations are simulated in your browser.</p>
    <div ref={view} className={'op-demo'+(expanded?' expanded':'')}>
      <div className="op-actions"><span className="op-label">DEMO · EN / RU</span>
        <button onClick={async()=>{
          if(document.fullscreenElement) await document.exitFullscreen();
          else if(expanded) setExpanded(false);
          else try {await view.current!.requestFullscreen();} catch {setExpanded(true);}
        }}>{expanded?'Exit full screen':'Full screen ⛶'}</button>
      </div>
      <iframe ref={demoRef} title="Monad Tools demo" src="/monad-tools-demo.html?v=d0b2b2dc54e2" sandbox="allow-scripts" referrerPolicy="no-referrer"/>
    </div>
  </>;
}
