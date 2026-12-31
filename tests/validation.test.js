const test = require('node:test');
const assert = require('node:assert/strict');
const {avatar, backup, catalogMessage} = require('../shared/validation');
const storage = require('../shared/storage');
const {DEFAULT_SETTINGS} = require('../shared/constants');
const sample = () => ({id:'emotesv2_a',token:'Hi',assetType:'STATIC',setId:'001'});
const valid = () => ({version:1, settings:structuredClone(DEFAULT_SETTINGS), favorites:[sample()],
  catalog:{permissionsUpdatedAt:45,groups:{global:{groupId:'global',type:'global',emotes:[sample()]}}}});
test('accepts a normal backup and requires the next native permission refresh',()=>{
  const result=backup(valid());
  assert.deepEqual(result.settings,DEFAULT_SETTINGS);
  assert.equal(result.catalog.permissionsUpdatedAt,0);
  assert.equal(result.favorites[0].token,'Hi');
});
test('only HTTPS Twitch image hosts without credentials or custom ports',()=>{
  assert.ok(avatar('https://static-cdn.jtvnw.net/jtv_user_pictures/abc.png'));
  for(const url of ['http://static-cdn.jtvnw.net/a','https://static-cdn.jtvnw.net.example.org/a',
    'https://static-cdn.jtvnw.net@other.example/a','https://static-cdn.jtvnw.net:8080/a','data:text/html,x','file:///x'])
    assert.equal(avatar(url),false);
});
test('untrusted imports never write even the valid fields',async()=>{
  let writes=0;
  const previous=global.chrome;
  global.chrome={storage:{local:{get(){},set(_,done){writes++;done()}}}};
  try {
    for(const mutate of [
      x=>x.catalog.groups.global.avatarUrl='https://example.com/track',
      x=>x.favorites[0].token='Hello\nWorld',
      x=>x.favorites[0].id='constructor',
      x=>x.favorites[0].token='/command',
      x=>x.settings.width.chatWidthPx=99999,
      x=>x.settings.rewards.oneClickRedeem='false',
      x=>x.settings.width.autoPoints=[{windowCm:10,chatCm:12}],
      x=>x.settings.width=JSON.parse('{"__proto__":{"enabled":true}}'),
      x=>x.groupOrder=Array(20001).fill('x'),
      x=>x.catalog.groups.global.emotes=[{id:'1',token:{}}],
      x=>x.favorites=Array(9000).fill({...sample(),unused:'x'.repeat(1024)})
    ]) {
      const input=valid();
      mutate(input);
      await assert.rejects(storage.importData(input));
    }
    assert.equal(writes,0);
  } finally {global.chrome=previous;}
});
test('catalog messages require the expected shape, scope and size',()=>{
  const entry={id:'1',token:'Hello'};
  const sets=[{id:'2',emotes:[entry]}];
  const msg={completeViewerSnapshot:true,payload:{data:{channel:{id:'3',login:'demo',self:{availableEmoteSets:sets}}}}};
  assert.ok(catalogMessage(msg));
  entry.token={};
  assert.equal(catalogMessage(msg),false);
  entry.token='Hello';
  sets[0].emotes=Array(10001).fill(entry);
  assert.equal(catalogMessage(msg),false);
  sets.length=0;
  assert.equal(catalogMessage(msg),false);
  msg.completeViewerSnapshot=false;
  assert.ok(catalogMessage(msg));
  msg.payload.data.channel.other='private';
  assert.equal(catalogMessage(msg),false);
});
test('storage failures are surfaced instead of claiming a successful import',async()=>{
  const previous=global.chrome;
  global.chrome={runtime:{lastError:{message:'quota'}},storage:{local:{get(){},set(_,done){done()}}}};
  try { await assert.rejects(storage.importData(valid()),/保存/); }
  finally {global.chrome=previous;}
});
