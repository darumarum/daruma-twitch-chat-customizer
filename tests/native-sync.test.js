const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = name => fs.readFileSync(require.resolve('../content/' + name), 'utf8');

function picker(open, loaded = true) {
  let clicks = 0, hidden = false, scans = 0;
  const button = { isConnected:true, getAttribute:()=>String(open) };
  const document = {
    querySelector:s => s.includes('picker-button') ? button : open ? {querySelectorAll:()=>loaded ? [1] : []} : null,
    documentElement:{classList:{add(){hidden=true},remove(){hidden=false}}},
    addEventListener(){}, removeEventListener(){}
  };
  const TCC = {};
  vm.runInNewContext(source('native-sync'), {TCC,document,location:{pathname:'/test'},setTimeout:queueMicrotask});
  return {run:()=>TCC.syncNativeEmotes(()=>{assert.ok(hidden);open=!open; clicks++;},()=>{scans++;return true}),
    state:()=>[open,hidden,clicks,scans]};
}
test('concurrent refresh opens and closes a hidden native picker only once', async ()=>{
  const app=picker(false);
  const refresh=app.run();
  assert.equal(refresh,app.run());
  assert.equal((await refresh).ok,true);
  assert.deepEqual(app.state(),[false,false,2,1]);
});
test('user-owned picker remains visible', async ()=>{
  const app=picker(true);
  await app.run();
  assert.deepEqual(app.state(),[true,false,0,1]);
});
test('timeout removes hidden state without replacing the catalog', async ()=>{
  const app=picker(false,false);
  assert.equal((await app.run()).ok,false);
  assert.deepEqual(app.state(),[false,false,2,0]);
});
test('native data is replayed without extra requests, credentials or unrelated fields', async ()=>{
  let calls=0, listener;
  const messages=[];
  const window={addEventListener(_,fn){listener=fn},postMessage(msg){messages.push(msg)},
    fetch:async()=>{calls++;return Response.json({data:{currentUser:{email:'private',availableEmotesForChannel:[
      {id:'set',owner:{login:'streamer',id:'2',email:'private'},emotes:[{id:'1',token:'Hi'}]}
    ]}}})}};
  vm.runInNewContext(source('native-emotes'),{window,location:{pathname:'/test',origin:'https://www.twitch.tv'}});
  const response=await window.fetch('https://gql.twitch.tv/gql',{body:'AvailableEmotesForChannel',
    get headers(){throw Error('unexpected access')}});
  assert.equal((await response.json()).data.currentUser.email,'private');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(messages.length,0);
  listener({source:window,origin:"https://www.twitch.tv",data:{channel:'TCC_BRIDGE_V1',type:'EMOTES_READY'}});
  assert.equal(calls,1);
  assert.equal(messages.length,1);
  assert.equal(messages[0].completeViewerSnapshot,true);
  assert.doesNotMatch(JSON.stringify(messages),/private/);
});
test('no credential readers or active emote requests remain',()=>{
  for(const file of ['native-emotes','page-bridge','main','rewards-state'])
    assert.doesNotMatch(source(file),/document\.cookie|authorization|auth-token|\.headers|ACTIVE_FETCH_EMOTES/i);
});
