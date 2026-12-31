import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import vm from "node:vm";

const root=resolve(import.meta.dirname,"..");
const require=createRequire(join(root,"package.json"));
const ts=require("typescript");

function files() {
  const out=["app/admin/page.tsx"];
  for(const f of readdirSync(join(root,"src/components/admin"))) {
    if(/\.(ts|tsx)$/.test(f)) out.push("src/components/admin/"+f);
  }
  return out;
}
const read=f=>readFileSync(join(root,f),"utf8");
const parse=(f,s)=>ts.createSourceFile(f,s,ts.ScriptTarget.Latest,true,f.endsWith(".tsx")?ts.ScriptKind.TSX:ts.ScriptKind.TS);
function walk(n,fn){fn(n);ts.forEachChild(n,c=>walk(c,fn));}
const isCall=(n,name)=>ts.isCallExpression(n)&&n.expression.getText()===name;

const handlers=[
 "handleRevealUserId","handleAckAlert","handleBlockUser","handleUnsuspendUser",
 "handleRefundJob","handleCancelJob","handleRetryPayout","handleOpenChat",
 "handleExportCase","handleExportDac7Csv","handleResolveReport","handleReplySupport",
 "handleCloseSupport","sendConfirmed",
];
const childProps=new Set([
 "onRevealId","onExportCase","onBlockUser","onUnsuspendUser","onResolveReport",
 "onReplySupport","onCloseSupport","onRefund","onRetry","onResolveAlert","props.onRefund",
 "props.onCancel","props.onRetry","props.onResolveAlert",
]);

function insideConfirmed(n) {
 for(let p=n.parent;p;p=p.parent) {
   if(ts.isPropertyAssignment(p)&&p.name.getText()==="onConfirm"&&(ts.isArrowFunction(p.initializer)||ts.isFunctionExpression(p.initializer))) {
     const obj=p.parent;
     const call=obj.parent;
     if(ts.isObjectLiteralExpression(obj)&&ts.isCallExpression(call)) {
       const name=call.expression.getText();
       if(["confirm","onConfirm","props.onConfirm"].includes(name)) return true;
     }
   }
 }
 return false;
}

export function audit(f,source) {
 const sf=parse(f,source);
 const errors=[];
 const err=n=>errors.push(f+":"+(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line+1)+" "+n.getText(sf).slice(0,140));
 walk(sf,n=>{
   if(ts.isVariableDeclaration(n)&&handlers.includes(n.name.getText(sf))&&n.initializer&&(ts.isArrowFunction(n.initializer)||ts.isFunctionExpression(n.initializer))) {
     const first=n.initializer.body&&ts.isBlock(n.initializer.body)?n.initializer.body.statements[0]:null;
     if(!first||!ts.isExpressionStatement(first)||!isCall(first.expression,"assertAdminConfirmed"))err(n);
   }
   if(ts.isCallExpression(n)) {
     const name=n.expression.getText(sf);
     if(name==="runConfirmedAdminAction"&&f!=="src/components/admin/confirm.tsx")err(n);
     const action=handlers.includes(name)||childProps.has(name);
     // AdminDetails forwards these guarded handlers only from its own confirmation callbacks.
     let forwarded=false;
     if(f==="app/admin/page.tsx"&&handlers.includes(name)) {
       for(let p=n.parent;p;p=p.parent) {
         if(ts.isJsxAttribute(p)) {
           const opening=p.parent.parent;
           if(["onRefund","onCancel","onRetry","onResolveAlert"].includes(p.name.getText(sf)) && opening.tagName?.getText(sf)==="AdminDetails") forwarded=true;
           break;
         }
       }
     }
     if(action&&!forwarded&&!insideConfirmed(n))err(n);
   }
   if(ts.isPropertyAssignment(n)&&n.name.getText(sf)==="method"&&ts.isStringLiteral(n.initializer)&&n.initializer.text.toUpperCase()!=="GET") {
     let guarded=false;
     for(let p=n.parent;p;p=p.parent) {
       if(ts.isArrowFunction(p)&&ts.isBlock(p.body)) {
         const first=p.body.statements[0];
         if(first&&ts.isExpressionStatement(first)&&isCall(first.expression,"assertAdminConfirmed"))guarded=true;
       }
     }
     if(!guarded)err(n);
   }
   if(ts.isJsxAttribute(n)&&n.name.getText(sf)==="onClick"&&n.initializer&&ts.isJsxExpression(n.initializer)&&n.initializer.expression&&ts.isIdentifier(n.initializer.expression)) {
     const name=n.initializer.expression.getText(sf);
     if(handlers.includes(name)||childProps.has(name))err(n);
   }
 });
 return errors;
}

test("every admin action is wired through the confirmation component",()=>{
 const errors=files().flatMap(f=>audit(f,read(f)));
 assert.deepEqual(errors,[]);
});

test("the audit detects an action that bypasses confirmation",()=>{
 const bad='export function X(){ const handleBlockUser = async () => { await apiFetch("users/1/suspend", {method:"POST"}); }; return <button onClick={() => handleBlockUser()}/>; }';
 assert.equal(audit("src/components/admin/bad.tsx",bad).length,3);
});

test("all known action handlers exist and network access is guarded",()=>{
 const all=files().map(read).join("\n");
 for(const h of handlers) assert.match(all,new RegExp("const "+h+"\\s*="),h);
 assert.match(read("app/admin/page.tsx"),/const apiFetch = useCallback\([\s\S]{0,120}assertAdminRequest\(path, init\)/);
 assert.match(read("src/components/admin/support-chat.tsx"),/async function supportFetch[^\n]*\{\s*assertAdminRequest\(path, init\)/);
 for(const f of files()) {
   if(["app/admin/page.tsx","src/components/admin/support-chat.tsx"].includes(f))continue;
   assert.doesNotMatch(read(f),/\bfetch\s*\(/,f+" makes a direct network request");
 }
 const page=read("app/admin/page.tsx");
 const direct=[...page.matchAll(/(?<![A-Za-z])fetch\s*\(/g)];
 assert.equal(direct.length,2,"only apiFetch and the initial read-only admin access check may call fetch");
});

test("runtime guard rejects unconfirmed writes and sensitive reads",async()=>{
 const js=ts.transpileModule(read("src/components/admin/confirm-guard.ts"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 const exports={};
 vm.runInNewContext(js,{exports,Error});
 const g=exports;
 assert.throws(()=>g.assertAdminRequest("jobs/1/cancel",{method:"POST"}),/Bekräfta/);
 assert.throws(()=>g.assertAdminRequest("users/1?reveal=1"),/Bekräfta/);
 assert.throws(()=>g.assertAdminRequest("users/1/export?format=json"),/Bekräfta/);
 assert.throws(()=>g.assertAdminRequest("dac7?year=2026&reveal=1"),/Bekräfta/);
 assert.throws(()=>g.assertAdminRequest("chats/1/messages"),/Bekräfta/);
 g.assertAdminRequest("jobs");
 await g.runConfirmedAdminAction(()=>g.assertAdminRequest("jobs/1/cancel",{method:"POST"}));
 assert.throws(()=>g.assertAdminConfirmed(),/Bekräfta/);
 await assert.rejects(g.runConfirmedAdminAction(()=>{throw new Error("fail");}),/fail/);
 assert.throws(()=>g.assertAdminConfirmed(),/Bekräfta/);
});
