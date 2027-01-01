import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";

test("mpv cancels retired loads and preserves controls through cache stalls", () => {
  const result = spawnSync(
    process.execPath,
    [
      "-e",
      `
    import { mock, spyOn } from "bun:test";
    import assert from "node:assert/strict";
    import { EventEmitter } from "node:events";
    import { Duplex } from "node:stream";
    const pending=[], launches=[], reports=[], connections=[], commands=[], children=[], addresses=[];
    mock.module("./src/server/helpers.ts",()=>({helper:()=>new Promise(resolve=>pending.push(resolve))}));
    const spawn=spyOn(await import("node:child_process"),"spawn").mockImplementation((path,args)=>{launches.push(args);const child=Object.assign(new EventEmitter(),{killed:false,kill(){this.killed=true;}});children.push(child);return child;});
    spyOn(await import("node:net"),"connect").mockImplementation((address)=>{
      addresses.push(address);
      const socket=new Duplex({read(){},write(chunk,encoding,callback){commands.push(JSON.parse(String(chunk)).command);callback();}});
      connections.push(socket);return socket;
    });
    const {createMpv}=await import("./src/server/mpv.ts");
    const player=createMpv(state=>reports.push(state));
    const load={type:"load",playbackId:"same",source:"https://media.example/old"};
    const settle=()=>new Promise(setImmediate);
    player.send(load); player.close(); pending.shift()("mpv"); await settle();
    assert.equal(launches.length,0,"closed adapter started a stale process");
    player.send(load);
    player.send({...load,source:"https://media.example/new",output:{picture:false,sound:true},preferences:{speed:1.5},startPosition:20});
    pending.shift()("mpv"); await settle();
    assert.equal(launches.length,0,"replaced load started a stale process with reused identity");
    pending.shift()("mpv"); await settle();
    assert.equal(launches.length,1);
    assert.equal(launches[0].includes("https://media.example/new"),false);
    connections.at(-1).emit("connect");
    assert.deepEqual(commands.at(-1),["loadfile","https://media.example/new"]);
    for(const arg of ["--vid=no","--force-window=no","--speed=1.5","--start=20"]) assert.ok(launches[0].includes(arg),arg);
    assert.equal(reports.at(-1).speed,1.5);
    player.send({...load,output:{picture:true,sound:false}});pending.shift()("mpv");await settle();
    assert.ok(launches[1].includes("--aid=no"));
    assert.notEqual(addresses[0],addresses[1],"replacement IPC cannot attach to the retiring player");
    const socket=connections.at(-1);
    socket.emit("connect");
    const event=async message=>{socket.push(JSON.stringify(message)+"\\n");await settle();};
    // mpv's curve is cubic: it is sent the number that plays at the gain a lone Device plays.
    const plays=volume=>(volume/100)**3;
    const setBeforeFile=()=>commands.slice(0,commands.findLastIndex(command=>command[0]==="loadfile")).findLast(command=>command[1]==="volume");
    player.send({type:"volume",volume:50});
    assert.equal(commands.at(-1)[1],"volume");
    assert.ok(Math.abs(plays(commands.at(-1)[2])-0.5)<1e-9,"a volume plays as loud in mpv");
    assert.equal(reports.at(-1).volume,50,"Core's number stays as it was set");
    await event(null);
    await event(7);
    await event({event:"file-loaded"});
    await event({event:"property-change",name:"paused-for-cache",data:true});
    assert.equal(reports.at(-1).status,"loading");
    assert.equal(reports.at(-1).buffering,true);
    player.send({type:"pause",playbackId:"same",paused:true});
    assert.deepEqual(commands.at(-1),["set_property","pause",true]);
    await event({event:"property-change",name:"pause",data:true});
    assert.equal(reports.at(-1).status,"paused","an explicit pause remains visible while mpv fills its cache");
    assert.equal(reports.at(-1).buffering,false);
    await event({event:"property-change",name:"paused-for-cache",data:false});
    assert.equal(reports.at(-1).status,"paused","cache recovery must not clear the user's pause");
    await event({event:"property-change",name:"pause",data:false});
    assert.equal(reports.at(-1).status,"playing");
    await event({event:"property-change",name:"paused-for-cache",data:true});
    await event({event:"end-file",reason:"eof",file_error:""});
    await event({event:"property-change",name:"duration"});
    await event({event:"property-change",name:"pause",data:false});
    assert.equal(reports.at(-1).status,"ended","unloading the finished file must not revive loading or playing");
    children.at(-1).emit("exit",0);
    assert.equal(reports.at(-1).status,"ended","normal mpv exit preserves completion");
    player.send({...load,playbackId:"next"});
    assert.equal(reports.at(-1).status,"loading");
    assert.equal(reports.at(-1).buffering,false,"a replacement is loading, not buffering the previous source");
    player.send({type:"stop",playbackId:"next"});
    assert.equal(reports.at(-1).buffering,false);
    player.send({...load,playbackId:"lost-ipc"});
    pending.pop()("mpv");await settle();
    // It starts at the volume set before, and one changed until its socket connects is set before the file loads.
    const started=Number(launches.at(-1).find(arg=>arg.startsWith("--volume=")).slice(9));
    assert.ok(Math.abs(plays(started)-0.5)<1e-9,"mpv starts as loud as a lone Device plays");
    player.send({type:"volume",volume:20});
    const lost=connections.at(-1);
    lost.emit("connect");
    assert.ok(Math.abs(plays(setBeforeFile()[2])-0.2)<1e-9,"a volume changed during the launch is set before the file loads");
    lost.destroy(new Error("fixture reset"));
    await settle();
    assert.equal(reports.at(-1).status,"error","an IPC reset stops the player without crashing Core");
    assert.match(reports.at(-1).error,/player (stopped|didn't start)/);
    const retries=[];
    const timers=spyOn(globalThis,"setTimeout").mockImplementation(callback=>{retries.push(callback);return 1;});
    player.send({...load,playbackId:"missing-ipc"});
    pending.pop()("mpv");await settle();
    const stuck=children.at(-1);
    for(let attempt=0;attempt<=50;attempt++) {
      connections.at(-1).emit("error",new Error("fixture no IPC"));
      if(attempt<50) retries.shift()();
    }
    assert.equal(reports.at(-1).status,"error","exhausted IPC retries must not leave loading forever");
    assert.match(reports.at(-1).error,/player (stopped|didn't start)/);
    assert.equal(stuck.killed,true,"an unreachable owned mpv must be stopped");
    assert.equal(retries.length,0);
    player.send({...load,playbackId:"retired-ipc"});
    pending.pop()("mpv");await settle();
    connections.at(-1).emit("error",new Error("fixture no IPC"));
    const retry=retries.shift();
    player.send({...load,playbackId:"fresh-ipc"});
    pending.pop()("mpv");await settle();
    const count=connections.length;
    retry();
    stuck.emit("exit",1);
    assert.equal(connections.length,count,"a retired retry cannot attach to newer playback");
    assert.equal(reports.at(-1).playbackId,"fresh-ipc");
    assert.equal(reports.at(-1).status,"loading","retired exit cannot fail newer playback");
    timers.mockRestore();
    spawn.mockImplementationOnce(()=>{throw Object.assign(new Error("spawn ENOEXEC"),{code:"ENOEXEC"});});
    const logged=spyOn(console,"warn").mockImplementation(()=>{});
    player.send({...load,playbackId:"refused"});
    pending.pop()("mpv");await settle();
    assert.equal(reports.at(-1).playbackId,"refused");
    assert.equal(reports.at(-1).status,"error","an mpv the system refuses to start stops the channel, not Core");
    assert.match(reports.at(-1).error,/player didn't start/);
    logged.mockRestore();
    player.close();
  `,
    ],
    { cwd: new URL("../", import.meta.url), encoding: "utf8" }
  );
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});
