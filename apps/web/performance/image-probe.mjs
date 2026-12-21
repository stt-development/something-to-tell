// Run explicitly outside Functional CI from apps/web. No files written.
import { chromium } from "@playwright/test";
import { build } from "vite";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
const built=await build({configFile:false,logLevel:"silent",define:{"process.env.NODE_ENV":'"production"'},
  esbuild:{jsx:"automatic"},build:{write:false,lib:{entry:fileURLToPath(new URL("./image-fixture.tsx",import.meta.url)),formats:["es"]}}});
const {output}=Array.isArray(built)?built[0]:built;
const url="data:text/javascript;base64,"+Buffer.from(output.find(i=>i.type==="chunk").code).toString("base64");
const css=output.find(i=>i.fileName.endsWith(".css")).source;
for(const count of [0,1,1000]){
  const cold=[];
  for(let i=0;i<5;i++){
    const browser=await chromium.launch();
    try{
      const page=await browser.newPage({viewport:{width:1440,height:900}});
      await page.setContent("<style>"+css+"</style>");
      const result=await page.evaluate(async({url,count,trace})=>(await import(url)).run(count,trace),{url,count,trace:i===4});
      if(result.originals || result.peak>64*1024*1024 || (i===4&&count&&!result.reads))throw Error(JSON.stringify(result));
      cold.push(result.ready);
      if(i===4){
        const {processInfo}=await (await browser.newBrowserCDPSession()).send("SystemInfo.getProcessInfo");
        const rss=processInfo.filter(p=>p.type==="renderer").reduce((n,p)=>n+Number(execFileSync("ps",["-o","rss=","-p",String(p.id)]).toString()),0);
        console.log(JSON.stringify({count,cold,median:[...cold].sort((a,b)=>a-b)[2],rendererKiB:rss,...result}));
      }
    }finally{await browser.close();}
  }
}
