// Runs the Quran speech model inside the browser (no server, no API key).
import {pipeline, env} from './vendor/transformers.min.js';
env.allowLocalModels=false;
env.useBrowserCache=true;
env.backends.onnx.wasm.wasmPaths=new URL('./vendor/',self.location.href).href;
env.backends.onnx.wasm.numThreads=1;
const MODELS=['nael239/tasme3-whisper-base-ar-quran-web','Mustanad/whisper-base-ar-quran-onnx','softmills/whisper-base-ar-quran-onnx'];
let asr=null,loading=null,warm=null;
const SHORT_WINDOW=true;
function post(m){self.postMessage(m)}
async function load(){
  if(asr) return asr;
  if(loading) return loading;
  loading=(async()=>{
    let lastErr;
    for(const id of MODELS){
      try{
        const files={};
        asr=await pipeline('automatic-speech-recognition',id,{dtype:'q8',device:'wasm',progress_callback:p=>{
          if(p.status==='progress'&&p.file){files[p.file]={l:p.loaded,t:p.total};let l=0,t=0;for(const k in files){l+=files[k].l;t+=files[k].t}post({type:'progress',loaded:l,total:t,file:p.file})}
          else if(p.status==='ready') post({type:'progress',ready:true});
        }});
        post({type:'ready',model:id});
        warm=asr(new Float32Array(16000),{language:'arabic',task:'transcribe'}).catch(()=>{}); // warm up so the first real judging is fast
        return asr;
      }catch(e){lastErr=e;post({type:'warn',text:'model '+id+' failed: '+(e&&e.message||e)})}
    }
    loading=null;
    throw lastErr||new Error('model load failed');
  })();
  return loading;
}
self.onmessage=async ev=>{
  const m=ev.data;
  try{
    if(m.type==='load'){await load();}
    else if(m.type==='transcribe'){
      const a=await load();
      if(warm)await warm;
      const t0=performance.now();
      // Whisper always encodes a fixed 30 s window, which costs the same for a 3 s verse. Use a smaller window when the audio is short (about 2.5x faster).
      const fe=a.processor&&a.processor.feature_extractor,sec=m.audio.length/16000;
      if(fe&&fe.config){const c=fe.config;if(!c.__n0){c.__n0=c.n_samples;c.__f0=c.nb_max_frames}
        const win=SHORT_WINDOW?(sec<=11?12:sec<=19?20:30):30;
        if(win===30){c.n_samples=c.__n0;c.nb_max_frames=c.__f0}else{c.n_samples=16000*win;c.nb_max_frames=win*100}}
      const long=m.audio.length>16000*28;
      const out=await a(m.audio,{language:'arabic',task:'transcribe',max_new_tokens:200,...(long?{chunk_length_s:28,stride_length_s:4}:{})});
      post({type:'result',id:m.id,text:out.text,ms:Math.round(performance.now()-t0)});
    }
  }catch(e){post({type:'error',id:m.id,text:String(e&&e.message||e)})}
};
