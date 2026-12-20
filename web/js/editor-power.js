import { EditorSelection, EditorState, Prec } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, showTooltip } from "@codemirror/view";
import * as commands from "@codemirror/commands";
import { selectNextOccurrence, selectSelectionMatches } from "@codemirror/search";
import { indentUnit, syntaxTree } from "@codemirror/language";
import { acceptCompletion, completionStatus, startCompletion } from "@codemirror/autocomplete";
import { languages } from "@codemirror/language-data";

export const TEXT = {
  bold:"Bold", italic:"Italic", strike:"Strikethrough", code:"Inline code", link:"Insert link",
  mark:"Highlight", comment:"Toggle comment", quote:"Block quote", bullet:"Bullet list",
  ordered:"Numbered list", task:"Task list", h1:"Heading 1", h2:"Heading 2", h3:"Heading 3", h4:"Heading 4",
  duplicate:"Duplicate lines", up:"Move lines up", down:"Move lines down", remove:"Delete lines",
  join:"Join lines", sort:"Sort lines ascending", reverse:"Sort lines descending",
  upper:"Uppercase", lower:"Lowercase", title:"Title case", next:"Select next occurrence",
  all:"Select all occurrences", expand:"Expand selection", left:"Previous subword", right:"Next subword",
  indent:"Indent list", outdent:"Outdent list", number:"Renumber list",
  format:"Format table", row:"Table · Add row below", dropRow:"Table · Delete row",
  col:"Table · Add column right", dropCol:"Table · Delete column", rise:"Table · Move row up", fall:"Table · Move row down",
  block:"Code block", rule:"Horizontal rule", table:"Table", image:"Image", alert:"GitHub alert", wiki:"Note link",
  copy:"Copy code", copied:"Copied", failed:"Copy failed", toolbar:"Formatting", 
  header:"Header", value:"Value", types:["NOTE","TIP","IMPORTANT","WARNING","CAUTION"],
  hints:"↑ ↓  ↵", symbols:{bold:"B",italic:"I",strike:"S",code:"<>",link:"↗",h2:"H2",bullet:"• ≡",ordered:"1 ≡",task:"☑",quote:"❝",mark:"A̲"},
};

const prefixes = {h1:"# ",h2:"## ",h3:"### ",h4:"#### ",bullet:"- ",ordered:"1. ",task:"- [ ] ",quote:"> "};
const pairs = {bold:["**"],italic:["*"],strike:["~~"],code:["`"],link:["[","](https://)"],mark:["<mark>","</mark>"],comment:["<!-- "," -->"]};
const cases = {
  upper:s=>s.toUpperCase(),lower:s=>s.toLowerCase(),
  title:s=>s.toLowerCase().replace(/\p{L}[\p{L}\p{M}’']*/gu,w=>w.charAt(0).toUpperCase()+w.slice(1))
};

function inline(view,id) {
  const {state}=view;
  view.dispatch(state.changeByRange(range=>{
    let {from,to}=range;
    if(range.empty && (cases[id] || id==="comment")){
      const target=cases[id]?state.wordAt(from):state.doc.lineAt(from);
      if(!target)return {range};
      ({from,to}=target);
    }
    const source=state.sliceDoc(from,to);
    const [a="",b=a]=pairs[id]||[];
    const unwrap=a && from>=a.length && state.sliceDoc(from-a.length,from)===a && state.sliceDoc(to,to+b.length)===b;
    const insert=cases[id]?cases[id](source):unwrap?source:a+source+b;
    if(unwrap){from-=a.length;to+=b.length}
    const start=from+(unwrap?0:a.length);
    const selection=id==="link" && source && !unwrap
      ? EditorSelection.range(start+source.length+2,from+insert.length-1)
      : EditorSelection.range(start,start+(cases[id]?insert.length:source.length));
    return {changes:{from,to,insert},range:selection};
  }));
}

const list=/^([ \t]*)([-+*]|\d+[.)])\s+/;
function renumber(lines){
  const counts=new Map();
  return lines.map(line=>{
    const m=list.exec(line);
    if(!m)return line;
    const depth=m[1].length;
    for(const d of counts.keys())if(d>depth)counts.delete(d);
    if(!/^\d/.test(m[2])){counts.delete(depth);return line}
    const n=(counts.get(depth)||0)+1;
    counts.set(depth,n);
    return line.replace(/\d+/,String(n));
  });
}

function transform(lines,id){
  if(id==="join")return [lines.join("\n").replace(/[ \t]*\n[ \t]*/g," ")];
  if(id==="sort"||id==="reverse")return [...lines].sort((a,b)=>a.localeCompare(b)*(id==="sort"?1:-1));
  const prefix=prefixes[id];
  const strip=lines.every(s=>id==="ordered"?/^\d+\. /.test(s):s.startsWith(prefix));
  return lines.map((s,i)=>strip?s.replace(id==="ordered"?/^\d+\. /:prefix,""):(id==="ordered"?i+1+". ":prefix)+s);
}

function editLines(view,id){
  const {doc,selection}=view.state;
  const {from,to,empty}=selection.main;
  let first=doc.lineAt(from).number,last=doc.lineAt(empty?to:to-1).number;
  const begin=first,end=last;
  const nesting=["indent","outdent","number"].includes(id);
  if(nesting){
    if(!list.test(doc.line(first).text)||inFence(view.state,from))return false;
    while(first>1 && list.test(doc.line(first-1).text))first--;
    while(last<doc.lines && list.test(doc.line(last+1).text))last++;
  }else if(id==="join" && first===last && last<doc.lines)last++;
  const a=doc.line(first).from,b=doc.line(last).to;
  const lines=doc.sliceString(a,b).split("\n");
  const unit=view.state.facet(indentUnit);
  const result=nesting?renumber(lines.map((s,i)=>{
    if(i+first<begin||i+first>end)return s;
    if(id==="indent")return unit+s;
    if(id==="outdent")return s.startsWith(unit)?s.slice(unit.length):s.replace(/^\s/,"");
    return s;
  })):transform(lines,id);
  const insert=result.join("\n");
  const map=(pos)=>{
    const l=doc.lineAt(pos),i=l.number-first;
    if(i>=result.length)return a+insert.length;
    return a+result.slice(0,i).reduce((n,s)=>n+s.length+1,0)+Math.max(0,result[i].length-(l.to-pos));
  };
  view.dispatch({changes:{from:a,to:b,insert},selection:empty?{anchor:map(from)}:
    nesting?{anchor:map(from),head:map(to)}:{anchor:a,head:a+insert.length},scrollIntoView:true});
  return true;
}

function cells(s){
  const clean=s.trim().replace(/^\|/,"").replace(/\|$/,"");
  const out=[""];
  for(let i=0;i<clean.length;i++){
    if(clean[i]==="\\" && i+1<clean.length)out[out.length-1]+=clean[i]+clean[++i];
    else if(clean[i]==="|")out.push("");
    else out[out.length-1]+=clean[i];
  }
  return out.map(x=>x.trim());
}
function tableEdit(lines,id,r,c){
  const rows=lines.map(cells);
  if(!rows[1]?.every(x=>/^:?-+:?$/.test(x))||rows[0].length!==rows[1].length)return;
  const width=rows.reduce((n,row)=>Math.max(n,row.length),0);
  for(const row of rows)while(row.length<width)row.push("");
  c=Math.min(c,width-1);
  if(id==="row"){r=Math.max(2,r+1);rows.splice(r,0,Array(width).fill(""))}
  if(id==="dropRow" && r>=2){rows.splice(r,1);r=Math.min(r,rows.length-1)}
  if(id==="col"){c++;rows.forEach((row,i)=>row.splice(c,0,i===1?"---":""))}
  if(id==="dropCol" && width>1){rows.forEach(row=>row.splice(c,1));c=Math.min(c,width-2)}
  const dest=r+(id==="rise"?-1:id==="fall"?1:0);
  if(r>=2 && dest>=2 && dest<rows.length){[rows[r],rows[dest]]=[rows[dest],rows[r]];r=dest}
  const sizes=rows[1].map((s,j)=>rows.reduce((n,row)=>Math.max(n,row[j].length),3+s.replace(/-/g,"").length));
  const rendered=rows.map((row,i)=>row.map((s,j)=>i===1?s.replace(/-+/, "-".repeat(sizes[j]-s.replace(/-/g,"").length)):s.padEnd(sizes[j])));
  const output=rendered.map(row=>"| "+row.join(" | ")+" |");
  const offset=output.slice(0,r).reduce((n,s)=>n+s.length+1,0)+2+rendered[r].slice(0,c).reduce((n,s)=>n+s.length+3,0);
  return {insert:output.join("\n"),offset};
}
function tableCommand(view,id){
  const {doc,selection}=view.state;
  const line=doc.lineAt(selection.main.head);
  let a=line.number,b=a;
  if(inFence(view.state,line.from)||!line.text.includes("|"))return;
  while(a>1 && doc.line(a-1).text.includes("|"))a--;
  while(b<doc.lines && doc.line(b+1).text.includes("|"))b++;
  const from=doc.line(a).from,to=doc.line(b).to;
  const c=cells(line.text.slice(0,selection.main.head-line.from)+"x").length-1;
  const edit=tableEdit(doc.sliceString(from,to).split("\n"),id,line.number-a,c);
  if(edit)view.dispatch({changes:{from,to,insert:edit.insert},selection:{anchor:from+edit.offset},scrollIntoView:true});
}

const native={
  duplicate:commands.copyLineDown,up:commands.moveLineUp,down:commands.moveLineDown,remove:commands.deleteLine,
  next:selectNextOccurrence,all:v=>{if(v.state.selection.main.empty)selectNextOccurrence(v);selectSelectionMatches(v)},
  expand:commands.selectParentSyntax,left:commands.cursorSubwordBackward,right:commands.cursorSubwordForward
};
const defaults={bold:"Mod+B",italic:"Mod+I",link:"Mod+K",quote:"Mod+'",next:"Mod+D",comment:"Mod+/"};
const tables=["format","row","dropRow","col","dropCol","rise","fall"];
function run(view,id){
  view.focus();
  if(native[id])native[id](view);
  else if(pairs[id]||cases[id])inline(view,id);
  else if(tables.includes(id))tableCommand(view,id);
  else editLines(view,id);
}
export function powerActions(getView){
  return [...Object.keys({...pairs,...prefixes,...cases,...native}),"join","sort","reverse","indent","outdent","number",...tables]
    .map(id=>({id:"power-"+id,label:TEXT[id],keys:defaults[id]||"",editorOnly:true,run:()=>run(getView(),id)}));
}

function inFence(state,pos){
  for(let n=syntaxTree(state).resolve(pos,1);n;n=n.parent)if(n.name==="FencedCode")return n;
  return null;
}

export function powerTests(check){
  check("power · join",transform(["one "," two"],"join")[0]==="one two");
  check("power · sort",transform(["b","a"],"sort").join("")==="ab");
  check("power · title",cases.title("élan TEST")==="Élan Test");
  check("power · task toggle",transform(["- [ ] test"],"task")[0]==="test");
  check("power · nested lists",renumber(["4. a","  3. b","7. c"]).join("|")==="1. a|  1. b|2. c");
  const t=["a|b",":--|--:","c|d","e|f"];
  check("power · table alignment",tableEdit(t,"format",2,0).insert.includes("| :--- | ---: |"));
  check("power · move row",tableEdit(t,"rise",3,0).insert.split("\n")[2].startsWith("| e"));
  check("power · escaped pipe",cells("| a\\|b | c |").length===2);
  check("power · add column",cells(tableEdit(t,"col",2,0).insert.split("\n")[0]).length===3);
}
