// Run with Node, or via run_wechat_mock.py to replay these test writes in C++.
const assert=require('node:assert/strict')
const {join}=require('../miniprogram/utils/provision')
async function test(){
 let calls=0
 for(const values of [['',''],['網'.repeat(11),''],['ssid','短'],['a\0b',''],['ssid','0'.repeat(63)+'g'],['SSID','A'.repeat(65)]]){
  await assert.rejects(join(...values,async()=>{calls++}))
 }
 assert.equal(calls,0)
 const packets=[]
 await join('測試網路🏠','A'.repeat(64),async data=>{packets.push([...data])})
 assert.deepEqual(packets[0],[0x54,1,16,64])
 assert.deepEqual(packets.at(-1),[0x56,1])
 const chunks=packets.slice(1,-1)
 assert.ok(chunks.every((d,i)=>d.length<=20&&d[0]===0x55&&d[1]===1&&d[2]===17*i))
 assert.equal(Buffer.from(chunks.flatMap(d=>d.slice(3))).toString(),'測試網路🏠'+'A'.repeat(64))
 let ops=[]
 await assert.rejects(join('test','test-key',async d=>{
  ops.push(d[0]);if(d[0]===0x55)throw Error('link lost')
 }))
 assert.deepEqual(ops,[0x54,0x55,0x57])
 ops=[]
 await assert.rejects(join('test','test-key',async d=>{ops.push(d[0]);throw Object.assign(Error(),{rc:9})}))
 assert.deepEqual(ops,[0x54])
 ops=[]
 await join('A'.repeat(32),'',async d=>{ops.push(d[0]);if(ops.length===1)throw Object.assign(Error(),{rc:8})})
 assert.deepEqual(ops,[0x54,0x54,0x55,0x55,0x56])
 if(process.argv.includes('--vectors'))process.stdout.write(JSON.stringify(packets))
 else console.log('PASS encrypted provisioning workflow: delayed pairing, UTF-8, bounds, NUL, abort, no password sent after refusal')
}
test().catch(e=>{console.error(e);process.exitCode=1})
