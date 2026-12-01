'use client';

import {useEffect, useRef, useState} from 'react';
import {createDesk, initialView} from './session.mjs';

export type Visit = {company:string; agent:string; area:string; purpose:string; duration:string; fee:string};
export type VisitSlot = {id:string; start:string; staff:string};
export type GoalPlan = {kind:string; source:string; steps:{id:string; title:string; criterion:string; next:string}[]};
export type GoalProgress = {stepId:string; evidence:string; next:string; bookingStatus:string; analysis?:string};
export type Workflow = {plan:GoalPlan; visit:Visit|null; slots:VisitSlot[]; practice:boolean};
type Turn = {role:'user'|'assistant'; text:string; start:number; end:number; playbackSuppressed?:boolean};
type DeskView = {
  mode:'idle'|'demo'|'live'; closing:boolean; waitingForUser:boolean; readyToCall:boolean; readyToPlan:boolean;
  configText:string; status:string; usage:string; turns:Turn[]; goalProgress:GoalProgress|null;
  advisors:[string,string][]; acoustic:[string,string][]; action:string; delivery:string;
  latencyMs:number|null; expertState:string; maaiState:string; micStatus:string; canChangeMic:boolean; micLevelDbfs:number; micNeedsReconnect:boolean; micChangeError:string;
};
type Start = (product:string, goal:string, target:string, proactive:boolean, workflow:Workflow) => void;

export function useDesk() {
  const [view, setView] = useState<DeskView>({...initialView, mode:'idle', goalProgress:null});
  const audioRef = useRef<HTMLAudioElement>(null);
  const desk = useRef<ReturnType<typeof createDesk> | null>(null);
  useEffect(() => {
    const instance = createDesk((fields:Partial<DeskView>)=>setView(before=>({...before,...fields})), audioRef);
    desk.current = instance;
    return () => { desk.current=null; instance.dispose(); };
  }, []);
  const startLive = (product:string, goal:string, target:string, proactive:boolean, deviceId:string, workflow:Workflow)=>{
    void desk.current?.startLive(product, goal, target, proactive, deviceId, workflow);
  };
  const startDemo:Start = (...args)=>{ desk.current?.startDemo(...args); };
  return {...view, audioRef, startLive, startDemo,
    applyOpeningPlan:(workflow:Workflow, plan:GoalPlan)=>desk.current?.applyOpeningPlan(workflow, plan) ?? false,
    switchMicrophone:(id:string)=>desk.current?.switchMicrophone(id) ?? Promise.resolve(false),
    sendDemo:(text:string)=>desk.current?.sendDemo(text), resumeConversation:()=>desk.current?.resumeConversation(),
    stop:()=>desk.current?.stop()};
}
