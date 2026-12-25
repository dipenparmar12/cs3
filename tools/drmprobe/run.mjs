import http from 'node:http';import fs from 'node:fs';import {spawn} from 'node:child_process';import path from 'node:path';
const here=import.meta.dirname;const [exe,shaka]=process.argv.slice(2);
const srv=http.createServer((q,r)=>{if(q.url==='/shaka.js'){r.setHeader('content-type','text/javascript');return r.end(fs.readFileSync(shaka))}r.setHeader('content-type','text/html');r.end(fs.readFileSync(path.join(here,'page.html')))});
await new Promise(r=>srv.listen(0,'127.0.0.1',r));
const ax='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ2ZXJzaW9uIjoxLCJjb21fa2V5X2lkIjoiYjMzNjRlYjUtNTFmNi00YWUzLThjOTgtMzNjZWQ1ZTMxYzc4IiwibWVzc2FnZSI6eyJ0eXBlIjoiZW50aXRsZW1lbnRfbWVzc2FnZSIsImtleXMiOlt7ImlkIjoiOWViNDA1MGQtZTQ0Yi00ODAyLTkzMmUtMjdkNzUwODNlMjY2IiwiZW5jcnlwdGVkX2tleSI6ImxLM09qSExZVzI0Y3Iya3RSNzRmbnc9PSJ9XX19.4lWwW46k-oWcah8oN18LPj5OLS5ZU-_AQv7fe0JhNjA';
const PR='com.microsoft.playready.recommendation',WV='com.widevine.alpha';
const axu='https://media.axprod.net/TestVectors/v7-MultiDRM-SingleKey/Manifest.mpd';
const ms='https://test.playready.microsoft.com';
const assets=[
 {name:'widevine axinom',ks:WV,url:axu,lic:'https://drm-widevine-licensing.axtest.net/AcquireLicense',hdr:{'X-AxDRM-Message':ax}},
 {name:'widevine shaka angel one',ks:WV,url:'https://storage.googleapis.com/shaka-demo-assets/angel-one-widevine/dash.mpd',lic:'https://cwip-shaka-proxy.appspot.com/no_auth'},
 {name:'widevine hls',ks:WV,url:'https://storage.googleapis.com/shaka-demo-assets/angel-one-widevine-hls/hls.m3u8',lic:'https://cwip-shaka-proxy.appspot.com/no_auth'},
 {name:'playready axinom',ks:PR,url:axu,lic:'https://drm-playready-licensing.axtest.net/AcquireLicense',hdr:{'X-AxDRM-Message':ax}},
 {name:'playready ms sl150 tears',ks:PR,url:ms+'/media/profficialsite/tearsofsteel_4k.ism/manifest.mpd',lic:ms+'/service/rightsmanager.asmx?cfg=(persist:false,sl:150)',maxH:1080},
 {name:'playready ms sl2000 tears',ks:PR,url:ms+'/media/profficialsite/tearsofsteel_4k.ism/manifest.mpd',lic:ms+'/service/rightsmanager.asmx?cfg=(persist:false,sl:2000)',maxH:1080},
 {name:'playready ms cbcs',ks:PR,url:ms+'/media/dash/APPLEENC_CBCS_BBB_1080p/1080p.mpd',lic:ms+'/service/rightsmanager.asmx?cfg=(persist:false,ck:W31bfVt9W31bfVt9W31bfQ==,ckt:aescbc)'},
];
const child=spawn(exe,['--url',`http://127.0.0.1:${srv.address().port}/`,'--data',path.join(process.env.RUNNER_TEMP??'/tmp','wvdata')],{stdio:['pipe','pipe','inherit']});
let buf='';let n=0;const end=c=>{child.kill();process.exit(c)};setTimeout(()=>{console.log('TIMEOUT');end(1)},480000);
child.on('exit',c=>{console.log('exit',c);process.exit(1)});
child.stdout.on('data',d=>{buf+=d;let i;while((i=buf.indexOf('\n'))>=0){const l=buf.slice(0,i);buf=buf.slice(i+1);const m=JSON.parse(l);
 if(m.eme){console.log(m.ua);for(const[k,v]of Object.entries(m.eme))if(v==='yes'||/\|h264\|cenc/.test(k))console.log(k,v)}else console.log(l);
 if(m.result){n++;spawn('powershell',['-File',path.join(here,'shot.ps1'),path.resolve('shots',n+'.png')],{stdio:'inherit'})}
 if(m.done||m.fatal)setTimeout(()=>end(0),2500)}});
child.stdin.write(JSON.stringify({assets})+'\n');
