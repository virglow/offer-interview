// One reviewed post per call. Invoke from the trusted OfferForge checkout.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const {isDeepStrictEqual: equal} = require('node:util');
const requireOk = (ok, msg) => { if (!ok) throw Error(msg); };
const read = file => {
  const bytes = fs.readFileSync(file);
  const s = bytes.toString('utf8');
  requireOk(Buffer.from(s).equals(bytes), '文件不是 UTF-8：'+file);
  return s;
};
const parse = text => JSON.parse(text.replace(/^\uFEFF/, ''));
const field = (s, name) => {
  requireOk(typeof s === 'string' && s.trim() && !/[\r\n\0]/.test(s), '缺少有效单行字段 '+name);
  return s.trim().replace(/\s+/g,' ');
};
const key = s => s.normalize('NFKC').replace(/[\s?？。]+$/g,'').trim().toLowerCase();
const list = p => p.sections.flatMap(s=>s.items);

// Keep private evidence in the plan. Only publish structured citations.
function selectFollowUps(items,ask,title,entries) {
  requireOk(Array.isArray(items) && items.length,'每道新题需要追问');
  const ranks=['interview','reference','inferred'];
  const legacy=items.every(v=>typeof v==='string');
  if(legacy) requireOk(items.length<=3,'每道新题最多 3 个追问');
  const candidates=items.map(item=>{
    if(legacy) return {question:field(item,'followUps'),rank:0};
    const rank=ranks.indexOf(item?.source);
    requireOk(rank>=0,'追问来源应为 interview、reference 或 inferred，不能混用旧格式');
    field(item.ref,'追问依据 ref');
    return {question:field(item.question,'追问 question'),rank,citations:item.citations};
  });
  const seen=new Set([key(ask),key(title)]);
  const selected=[];
  for(const {question,rank,citations} of candidates.sort((a,b)=>a.rank-b.rank)) {
    const k=key(question);
    requireOk(/[?？]$/.test(question) && !question.includes('｜') && k,'追问须为单行问句且不含全角竖线');
    if(seen.has(k)) {
      requireOk(!legacy,'追问不能重复原题或其他追问');
      continue;
    }
    seen.add(k);
    if(selected.length>=3) continue;
    selected.push(question);
    if(entries && !legacy) {
      const refs=rank===2 ? [{kind:'ai'}] : citations;
      const allowed=[['interview','web','local'],['web','local'],['ai']][rank];
      requireOk(Array.isArray(refs) && refs.length && refs.every(r=>allowed.includes(r?.kind)) &&
        (rank!==0 || refs.some(r=>r.kind==='interview')), '追问缺少与来源对应的 citations：'+question);
      entries.push([question,refs]);
    }
  }
  requireOk(selected.length,'没有区别于主问的有效追问');
  return selected;
}
function selectFollowUpDetails(items,ask,title) {
  const entries=[];
  const followUps=selectFollowUps(items,ask,title,entries);
  return {followUps,followUpSources:Object.fromEntries(entries)};
}
function loadCore() {
  const app = process.cwd();
  const ts = require(path.join(app,'node_modules/typescript'));
  require.extensions['.ts'] = (m,file) => m._compile(ts.transpileModule(read(file),{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}
  }).outputText,file);
  const core = name=>require(path.join(app,'src/core',name+'.ts'));
  return {...core('parser'),...core('import-writer'),...core('profile')};
}

// Stage beside each target. Refuse stale edits and undo our own earlier replacement on failure.
function save(inputs, outputs) {
  const staged = new Map(), done = [];
  const replace = (file,text) => {
    const tmp = file+'.'+randomUUID()+'.tmp';
    fs.writeFileSync(tmp,text,{flag:'wx',mode:fs.statSync(file).mode});
    return tmp;
  };
  try {
    for (const [file,text] of outputs) if (inputs.get(file)!==text)
      staged.set(file,replace(file,text));
    for (const [file,tmp] of staged) {
      for (const [f,src] of inputs) requireOk(read(f)===(done.includes(f)?outputs.get(f):src),'文件已变化，请重新读取：'+f);
      fs.renameSync(tmp,file);
      done.push(file);
    }
    for (const [file,text] of outputs) requireOk(read(file)===text,'回读不一致：'+file);
  } catch (err) {
    for (const file of done.reverse()) {
      requireOk(read(file)===outputs.get(file),'发现并发修改，请核对两份文件：'+file);
      fs.renameSync(replace(file,inputs.get(file)),file);
    }
    throw err;
  } finally {
    for (const f of staged.values()) if(fs.existsSync(f)) fs.unlinkSync(f);
  }
}

function main() {
  const [dir,source,mode,...rest] = process.argv.slice(2);
  requireOk(dir && source && (!mode || mode==='--apply') && !rest.length,
    'node import_post.cjs <workspace-dir> <plan.json|-> [--apply]');
  const root = fs.realpathSync(dir);
  function inside(rel) {
    const file=fs.realpathSync(path.resolve(root,rel));
    const sub=path.relative(root,file);
    requireOk(!path.isAbsolute(sub) && !sub.split(path.sep).includes('..') && fs.statSync(file).isFile(),'工作区路径无效');
    return file;
  }
  const inputs=new Map();
  function original(f){const text=read(f); inputs.set(f,text); return text;}
  const cfg=parse(original(inside('workspace.json')));
  const k=inside(cfg.paths.knowledge), p=inside(cfg.paths.posts);
  requireOk(k!==p && [k,p].every(f=>/\.md$/i.test(f)),'题库与帖子必须是两个独立的 Markdown 文件');
  const initial=original(k), posts=original(p);
  const {buildLibrary,parseKnowledge,markdownDocument,applyImportToMarkdown,normalizeProfilesData}=loadCore();
  const profiles=cfg.paths.profiles && fs.existsSync(path.resolve(root,cfg.paths.profiles)) ?
    normalizeProfilesData(parse(original(inside(cfg.paths.profiles)))).profiles.filter(x=>x.enabled) : [];
  const old=buildLibrary(initial,posts);
  const plan=parse(read(source==='-'?0:source));
  requireOk(Array.isArray(plan.items) && plan.items.length,'面经没有题目');
  const asks=plan.items.map(x=>field(x.ask,'ask'));
  requireOk(asks.every(a=>!a.includes('／') && !/→\s*\[|\]\([^)]*#/.test(a)),'原问法含保留分隔符，请先核对');
  const link=plan.link?field(plan.link,'link'):'';
  requireOk(!link || /^https?:\/\/\S+$/i.test(link),'原帖链接无效');
  const fingerprint=createHash('sha256').update(link || JSON.stringify([...new Set(asks.map(key))].sort())).digest('hex').slice(0,10);
  const label=plan.title?field(plan.title,'title'):'未署名面经-'+fingerprint;
  requireOk(!label.includes('；') && !/（出现\s*\d+\s*次）/.test(label),'标题含来源分隔符');
  const now=new Date();
  const today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
  let date=plan.date?field(plan.date,'date'):today;
  let name=plan.date?label:label+'（导入日期）';
  const candidates=old.posts.filter(x=>(link && x.link===link) ||
    (x.name===name && (plan.date?x.date===date:
      (x.date===date || list(x).some(i=>asks.some(a=>key(a)===key(i.ask)))))));
  requireOk(candidates.length<=1,'匹配到多个来源，请核对日期和帖子名');
  const post=candidates[0];
  if (post) {
    requireOk(!post.link || !link || post.link===link,'同名同日帖子链接冲突');
    requireOk(!plan.date || date===post.date,'原帖链接对应的日期不同');
    requireOk(!plan.title || label===post.name.replace(/（导入日期）$/,''),'原帖链接对应的标题不同');
    date=post.date; name=post.name;
  }
  const entry=date+' '+name;
  const relative=path.relative(path.dirname(p),k).split(path.sep).map(s=>encodeURIComponent(s).replace(/\(/g,'%28').replace(/\)/g,'%29')).join('/');
  const sections=initial.split(/\r?\n/).flatMap(s=>s.match(/^#{2,3}\s+(.+?)\s*$/)?.slice(1)||[]);
  const ids=[],added=[],touched=new Set(),newRows=[],aliases=new Map();
  let knowledge=initial;
  for (const [idx,item] of plan.items.entries()) {
    const ask=asks[idx];
    const title=field(item.title||ask,'title');
    const current=parseKnowledge(knowledge).questions;
    let id=item.existingId;
    if (item.sameAs!==undefined) {
      requireOk(!id && Number.isInteger(item.sameAs) && item.sameAs>=1 && item.sameAs<=idx,'sameAs 应指向前面的题目序号');
      id=ids[item.sameAs-1];
    }
    const hits=current.filter(q=>[q.title,...q.variants].some(v=>key(v)===key(ask)||key(v)===key(title)));
    if(!id && hits.length) {
      requireOk(hits.length===1,'同一问法有多个候选，请标明 existingId');
      id=hits[0].id;
    }
    const stage={postDate:date,postTitle:name,skipped:[],matched:[],newQuestions:[]};
    if(id) {
      const matches=current.filter(q=>q.id===id);
      requireOk(matches.length===1,'题号不存在或重复：'+id);
      const q=matches[0];
      requireOk(knowledge.replace(/^\ufeff/,'').split(/\r?\n/)[q.line-2]==='<a id="'+id+'"></a>','题号锚点异常：'+id);
      const known=[q.title,...q.variants].some(v=>v===ask);
      if(!q.sources.includes(entry) || !known) stage.matched.push({existingId:id,ask});
    } else {
      const section=field(item.section,'section');
      requireOk(sections.filter(h=>h===section).length===1,'请使用题库中唯一的完整分类标题：'+section);
      const points=item.points?.map(v=>field(v,'point'));
      requireOk(points && points.length>=3 && points.length<=6 && new Set(points).size===points.length &&
        !points.some(v=>v.includes('｜')),'得分点需为 3～6 条，互不重复且不含全角竖线');
      const memory=field(item.memory,'memory');
      const {followUps,followUpSources}=selectFollowUpDetails(item.followUps,ask,title);
      let beforeId=item.beforeId?field(item.beforeId,'beforeId'):undefined;
      if(item.beforeItem!==undefined) {
        requireOk(!beforeId && Number.isInteger(item.beforeItem) && item.beforeItem>=1 && item.beforeItem<=idx,
          'beforeItem 只能指向本批前面的题目，不能同时指定 beforeId');
        beforeId=ids[item.beforeItem-1];
      }
      if(beforeId) requireOk(item.chain,'指定插入位置时需填 chain');
      const answer=item.answer?.trim().replace(/\r\n?/g,'\n');
      requireOk(answer && !answer.includes('**记忆主线**'),'answer 只填背诵正文，主线单填');
      if (item.projectId) {
        const profile=profiles.find(x=>x.id===item.projectId);
        requireOk(profile,'项目未启用，请勿绑定项目');
        const content=[title,memory,answer,...points,...followUps].join('\n').toLowerCase();
        requireOk(!profile.excludedTech.some(t=>content.includes(t.toLowerCase())),'包含项目排除技术，请核对画像');
      }
      stage.newQuestions.push({ask,title,tempId:String(idx),section,points,followUps,followUpSources,beforeId,projectId:item.projectId,
        chain:item.chain?field(item.chain,'chain'):'',answer:'**记忆主线**：'+memory+'\n\n'+answer});
    }
    if(stage.matched.length || stage.newQuestions.length) {
      const result=applyImportToMarkdown(knowledge,'',stage,[],relative);
      requireOk(!result.warnings.length,result.warnings.join('\n'));
      knowledge=result.knowledgeText;
      if(!id) {
        id=result.addedIds[0];
        const fresh=parseKnowledge(knowledge).questions.find(q=>q.id===id);
        const draft=stage.newQuestions[0];
        requireOk(fresh && equal(fresh.followUps,draft.followUps) &&
          equal(fresh.followUpSources??{},draft.followUpSources??{}),'追问或来源回读失败，请检查问句及 OfferForge 版本');
        requireOk(fresh && fresh.title===title && (fresh.h3||fresh.h2)===draft.section &&
          fresh.h4===draft.chain.replace(/^链[：:]\s*/,'') && equal(fresh.points,draft.points) && fresh.status==='⏳' &&
          fresh.answer===draft.answer && fresh.project===(draft.projectId||''),'新题回读或归类失败：'+title);
        added.push(id);
      }
    }
    ids.push(id);
    touched.add(id);
    const prev=post?list(post).filter(i=>i.ask===ask):[];
    if(prev.some(i=>i.ids.includes(id))) continue;
    const pair=JSON.stringify([ask,id]);
    if(!aliases.has(pair)) newRows.push(ask+' → ['+id+']('+relative+'#'+id+')');
    aliases.set(pair,id);
  }
  const doc=markdownDocument(posts),lines=doc.lines;
  const summary=plan.summary?field(plan.summary,'summary'):'';
  const newLink=link?'链接：'+link:'';
  const numbered=n=>newRows.map((s,i)=>(i+n+1)+'. '+s);
  if (!post) {
    let pos=lines.length;
    while(pos && !lines[pos-1].trim())pos--;
    doc.insert(pos,[...(pos?(lines[pos-1]==='---'?['']:['','---','']):[]),'## '+entry,'',
      ...(newLink?[newLink,'']:[]),...numbered(0),...(summary?['','**小结**：'+summary]:[])]);
  } else {
    const n=Math.max(0,...list(post).map(i=>i.no));
    let end=old.posts[post.index+1]?.line-1 || lines.length;
    while(end>post.line && (!lines[end-1].trim() || lines[end-1].trim()==='---'))end--;
    let pos=end;
    for(let j=post.line;j<end;j++) if(lines[j].startsWith('**小结**')){pos=j;break;}
    while(pos>post.line && !lines[pos-1].trim())pos--;
    if(summary && !post.summary)doc.insert(end,['','**小结**：'+summary]);
    if(newRows.length)doc.insert(pos,numbered(n));
    if(newLink && !post.link)doc.insert(post.line,['',newLink]);
  }
  const revised=doc.text();
  const after=buildLibrary(knowledge,revised);
  const errors=after.checks.filter(msg=>!old.checks.includes(msg));
  requireOk(!errors.length,errors.join('\n'));
  const resolved=after.posts.filter(x=>x.title===entry);
  requireOk(resolved.length===1 && ids.every((id,i)=>list(resolved[0]).some(row=>row.ask===asks[i]&&row.ids.includes(id))),
    '帖子原问法或题号回读失败');
  for(const id of touched) {
    const q=after.byId.get(id);
    requireOk(q && q.sources.filter(x=>x===entry).length===1 && q.freqWritten===q.freq && q.sources.length===q.freq,
      '来源、帖子与次数不一致：'+id);
  }
  for(const q of old.questions) {
    const next=after.byId.get(q.id);
    requireOk(next && ['title','path','status','project','reviews','pointStatsStart','answer','points','followUps','followUpSources'].every(f=>equal(q[f],next[f])),
      '旧题内容或历史有变化：'+q.id);
  }
  const changed=knowledge!==initial || posts!==revised;
  if(mode && changed) save(inputs,new Map([[k,knowledge],[p,revised]]));
  console.log(JSON.stringify({mode:mode?'apply':'dry-run',entry,link:resolved[0].link,changed,added,
    matched:[...touched].filter(id=>!added.includes(id)),newReferences:newRows.length,
    mapping:asks.map((ask,i)=>[ask,ids[i]]),...(!mode?{cards:added.map(id=>after.byId.get(id))}:{})},null,2));
}
module.exports={selectFollowUps,selectFollowUpDetails};
if(require.main===module) {
  try{main();}catch(err){console.error(err.message);process.exitCode=1;}
}
