import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeEnglishCopy, validEnglishCopy } from "../packages/backend/src/editorial/localize.ts";
import { normalizeGlossary } from "../packages/backend/src/editorial/english-glossary.ts";
import type { PublicationCopyInput } from "../packages/backend/src/publication/localizations.ts";
const input = (title:string):PublicationCopyInput => ({title,summary:null,reason:null,articleRevision:1,publicationRevision:1,
  originalTitle:null,sourceTitle:title,sourceExcerpt:null,sourceLanguage:null,visibility:"public",bodyMode:"summary"});
test("approved names normalize cached aliases and retain model and mission identifiers",()=>{
  for(const [source,answer,expected] of [
    ["双十一活动","Double11 event","Double 11 event"],
    ["智平方获融资","AI2 Robotics raises funding","AI² Robotics raises funding"],
    ["三迪斯维发布相机","3D-Space Vision launches cameras","sandisiwei launches cameras"],
    ["三迪斯维发布相机","3D-SW launches cameras","sandisiwei launches cameras"],
    ["力箭二号遥二发射","Lijian-2 Y2 launched","PR-2 Y2 launched"],
    ["三七互娱参与投资","37 Interactive Entertainment invests","37 Interactive Entertainment invests"],
    ["智平方（AI² Robotics）发布AlphaBot 2","AI² Robotics launches AlphaBot 2","AI² Robotics launches AlphaBot 2"],
  ]){
    const p=input(source),copy=normalizeEnglishCopy(p,{title:answer});
    assert.equal(copy?.title,expected);assert.equal(validEnglishCopy(p,copy!),true);
  }
});
test("name digits do not exempt wrong amounts, unknown identifiers, missing names or extra names",()=>{
  for(const [source,target] of [
    ["智平方融资2亿元","AI² Robotics raises 300 million yuan"],
    ["力箭二号遥二发射","PR-3 Y2 launched"],
    ["力箭二号遥二发射","PR-2 Y3 launched"],
    ["三七互娱参与投资","An investor participates"],
    ["某公司融资2亿元","37 Interactive Entertainment raises 200 million yuan"],
    ["双十一活动","Double 110 event"],
    ["智平方获融资","AI² Robotics and AI² Robotics raise funding"],
    ["智平方（AI² Robotics）发布AlphaBot 2","AI² Robotics launches AlphaBot 3"],
  ])assert.equal(validEnglishCopy(input(source),{title:target,summary:null,reason:null,origin:"model"}),false,source+" -> "+target);
  assert.equal(normalizeGlossary("其他公司发布相机","3D-SW launches cameras"),"3D-SW launches cameras");
});
