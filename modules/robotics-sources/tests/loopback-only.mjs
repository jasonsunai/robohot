import net from 'node:net';
const connect=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args){
 let a=Array.isArray(args[0])?args[0]:args, o=a[0];
 const host=typeof o==='object'&&o!==null?o.host:typeof a[1]==='string'?a[1]:undefined;
 const local=h=>['localhost','127.0.0.1','::1','[::1]'].includes(h);
 if(host&&!local(host)) {
   if(typeof o!=='object'||typeof o.lookup!=='function'||net.isIP(host))throw new Error(`Test isolation blocked non-loopback connection: ${host}`);
   const lookup=o.lookup; o={...o,lookup(name,options,done){lookup(name,options,(error,address,family)=>{
     if(error)return done(error,address,family);
     const addresses=Array.isArray(address)?address.map(a=>a.address):[address];
     if(!addresses.length||addresses.some(a=>!local(a)))return done(new Error(`Test isolation blocked non-loopback resolved address for ${host}`));
     done(null,address,family);
   });}};
   if(Array.isArray(args[0]))args[0][0]=o;else args[0]=o;
 }
 return connect.apply(this,args);
};
