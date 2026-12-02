/* RotSac v4: offline, CodeMirror 5 compatible language-aware autocomplete.
   Lightweight starter suggestions + identifiers from the current file, not a full LSP. */
(function(global){
'use strict';
const WORDS={
 python:[
 ['print()','Output a value'],['property()','Create a property'],['pow()','Raise a number to a power'],['pass','Empty statement'],['pop()','Remove an item'],['pprint()','Pretty print (import pprint)'],['pathlib','Filesystem path library'],['pip','Python package installer'],['__package__','Module metadata'],
 ...'abs all any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile complex delattr dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len list locals map max memoryview min next object oct open ord range repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip __import__'.split(' ').map(v=>[v+'()', 'Python builtin']),
 ...'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda nonlocal not or raise return try True while with yield None'.split(' ').map(v=>[v,'Python keyword']),
 ...'append() extend() insert() remove() pop() clear() index() count() sort() reverse() copy() get() items() keys() values() update() setdefault() split() join() strip() replace() startswith() endswith() lower() upper() encode() decode() read() write() close()'.split(' ').map(v=>[v,'Python method'])
 ],
 javascript:[
 ...'console.log() console.error() console.warn() document.querySelector() document.querySelectorAll() JSON.stringify() JSON.parse() Array.from() Object.keys() Object.values() Object.entries() setTimeout() setInterval() clearTimeout() fetch() Promise.all() Math.random() Math.floor() Number() String() Boolean() parseInt() parseFloat() isNaN()'.split(' ').map(v=>[v,'JavaScript API']),
 ...'const let var function async await return if else switch case for while do break continue try catch finally throw new class extends import export default null undefined true false this super typeof instanceof in of delete void yield debugger'.split(' ').map(v=>[v,'JavaScript keyword']),
 ...'push() pop() shift() unshift() map() filter() reduce() find() findIndex() includes() indexOf() forEach() some() every() sort() slice() splice() replace() trim() split() join() toLowerCase() toUpperCase() addEventListener()'.split(' ').map(v=>[v,'JavaScript method'])
 ],
 c:[
 ['#include','C preprocessor directive','#include <|>'],
 ...'printf() scanf() fgets() puts() malloc() free() strlen() strcmp() memcpy()'.split(' ').map(v=>[v,'C standard library']),
 ...'int char long short void float double static const struct enum typedef return if else for while switch break continue sizeof'.split(' ').map(v=>[v,'C keyword'])
 ],
 cpp:[
 ['#include','C++ preprocessor directive','#include <|>'],
 ['for loop','C++ snippet','for (int i = 0; i < |; ++i) {\n    \n}'],
 ['class definition','C++ snippet','class | {\npublic:\n    \n};'],
 ...'printf() puts() scanf() perror() pow() push_back() pop_back() size() begin() end() sort() min() max() swap() find() getline() array<> deque<> queue<> stack<> priority_queue<> vector<> string map<> unordered_map<> set<> pair<> cout cin endl std::cout std::cin std::endl'.split(' ').map(v=>[v,'C++ function / STL']),
 ...'int long long float double bool char void auto const constexpr static inline public private protected class struct return if else for while do switch case break continue template typename namespace using try catch throw new delete true false nullptr'.split(' ').map(v=>[v,'C++ keyword'])
 ],
 java:[
 ...'System.out.println() System.out.print() System.out.printf() String.valueOf() Integer.parseInt() Math.max() Math.min() Math.pow() Arrays.sort() ArrayList<>() HashMap<>() Scanner() size() length() equals() substring() charAt()'.split(' ').map(v=>[v,'Java API']),
 ...'public private protected static final class interface extends implements new return int long float double boolean char byte short void if else for while do switch case break continue try catch finally throw throws import package this super null true false'.split(' ').map(v=>[v,'Java keyword'])
 ],
 go:[
 ...'print() println() fmt.Println() fmt.Printf() fmt.Scan() make() len() cap() append() copy() delete() close() panic() recover()'.split(' ').map(v=>[v,'Go builtin']),
 ...'package import func var const type struct interface map chan go defer select case switch default if else for range return break continue true false nil'.split(' ').map(v=>[v,'Go keyword'])
 ],
 rust:[
 ...'println!() print!() eprintln!() format!() vec![] Some() Ok() Err() unwrap() expect() clone() iter() into_iter() collect() push()'.split(' ').map(v=>[v,'Rust macro / method']),
 ...'fn let mut const static impl struct enum trait pub use mod crate self Self super async await match if else for while loop break continue return move ref type where as in true false'.split(' ').map(v=>[v,'Rust keyword'])
 ],
 html:[
 ...'div span button input form label section article header footer main nav aside h1 h2 h3 h4 p a img ul ol li table tr td th thead tbody script style link meta title body head html select option textarea details summary strong em code pre video audio canvas'.split(' ').map(v=>[v,'HTML element'])
 ],
 css:[
 ...'display position color background background-color border border-radius padding margin width height max-width min-width gap flex grid grid-template-columns align-items justify-content font-size font-family font-weight opacity transition transform animation box-shadow overflow z-index cursor :hover :focus :active @media @keyframes'.split(' ').map(v=>[v,'CSS property'])
 ]
};
function langForFile(filename){const ext=String(filename||'').split('.').pop().toLowerCase();return ({py:'python',js:'javascript',jsx:'javascript',mjs:'javascript',cjs:'javascript',ts:'javascript',tsx:'javascript',cpp:'cpp',c:'c',cc:'cpp',cxx:'cpp',h:'cpp',hpp:'cpp',java:'java',go:'go',rs:'rust',html:'html',htm:'html',css:'css'}[ext]||'javascript')}
const HEADERS = {
 c: 'assert.h ctype.h errno.h limits.h math.h stdbool.h stddef.h stdint.h stdio.h stdlib.h string.h time.h',
 cpp: 'algorithm array bitset chrono cmath deque fstream functional iomanip iostream limits list map memory numeric optional queue set sstream stack string tuple unordered_map unordered_set utility vector bits/stdc++.h'
};
const SNIPPETS = {
 python: [['for loop','Python snippet','for item in |:\n    pass']],
 javascript: [['for loop','JavaScript snippet','for (const item of |) {\n    \n}']],
 java: [['main method','Java snippet','public static void main(String[] args) {\n    |\n}']],
 rust: [['main function','Rust snippet','fn main() {\n    |\n}']],
 c: [['main function','C snippet','int main(void) {\n    |\n    return 0;\n}']],
 html: [['html document','HTML snippet','<!doctype html>\n<html lang="en">\n  <head><meta charset="utf-8"><title></title></head>\n  <body>|</body>\n</html>']]
};
function getCompletions(language,prefix,documentText,context){
 const p=String(prefix||'').toLowerCase(), seen=new Set();
 if(context==='header'){
  return (HEADERS[language] || '').split(' ').filter(header=>header && header.startsWith(p))
   .slice(0,12).map(header=>[header,'Standard header',header+'|>']);
 }
 if(!p)return [];
 const local=(String(documentText||'').match(/\b[A-Za-z_$][A-Za-z0-9_$]{2,}\b/g)||[]).map(w=>[w,'In this file']);
 const shortName=word=>word.replace(/[()!<\[].*$/,'').toLowerCase();
 return [...(WORDS[language]||[]),...(SNIPPETS[language]||[]),...local].filter(([word,,snippet])=>{
  const key=shortName(word);
  if(!key.startsWith(p)||(!snippet&&word===prefix)||seen.has(word))return false;
  seen.add(word);return true;
 }).sort((a,b)=>shortName(a[0]).length-shortName(b[0]).length||a[0].localeCompare(b[0])).slice(0,12);
}
function attach(cm,filename){
 const dropdown=document.createElement('div'); dropdown.className='rotsac-completion-menu';dropdown.setAttribute('role','listbox');dropdown.hidden=true;document.body.appendChild(dropdown);
 let suggestions=[],active=0,from=null,to=null,timer=null;
 function close(){dropdown.hidden=true;suggestions=[];from=null;to=null;}
 function pick(index){
  if(!suggestions[index]||!from||!to)return;
  const [label,,snippet]=suggestions[index];
  const text=snippet ? snippet.replace('|','') : label;
  const start={line:from.line,ch:from.ch},end={line:to.line,ch:to.ch};
  cm.replaceRange(text,start,end,'complete');
  const offset=snippet ? snippet.indexOf('|') : text.length - (/\(\)$|<>$|\[\]$/.test(text)?1:0);
  const lines=text.slice(0,offset).split('\n');
  const cursor={line:start.line+lines.length-1,ch:(lines.length===1?start.ch:0)+lines.at(-1).length};
  cm.setCursor(cursor);cm.focus();close();
 }
 function render(){
  dropdown.replaceChildren();suggestions.forEach(([word,detail],i)=>{
   const row=document.createElement('button');row.type='button';row.className='rotsac-completion-item'+(i===active?' selected':'');row.setAttribute('role','option');row.setAttribute('aria-selected',String(i===active));
   const wordEl=document.createElement('span');wordEl.textContent=word;wordEl.className='suggestion-word';
   const detailEl=document.createElement('span');detailEl.textContent=detail;detailEl.className='suggestion-detail';
   row.append(wordEl,detailEl);row.addEventListener('mousedown',e=>{e.preventDefault();pick(i)});dropdown.append(row);
  });
  const pos=cm.cursorCoords(null,'window');
  const maxWidth=315;dropdown.style.left=`${Math.max(8,Math.min(pos.left,window.innerWidth-maxWidth-8))}px`;
  dropdown.style.top=`${Math.min(pos.bottom+5,window.innerHeight-100)}px`;
  dropdown.style.maxHeight=`${Math.min(280,Math.max(100,window.innerHeight-pos.bottom-22))}px`;
  dropdown.hidden=false;
 }
 function update(force=false){
  if(cm.getOption('readOnly'))return close();
  const cursor=cm.getCursor(),line=cm.getLine(cursor.line),before=line.slice(0,cursor.ch);
  const language=langForFile(filename());
  const header=HEADERS[language] && /^\s*#\s*include\s*[<"]([^>"]*)$/.exec(before);
  const match=header || /((?:#|[A-Za-z_$])[A-Za-z0-9_$.]*(?:::[A-Za-z0-9_$]*)*)$/.exec(before);
  if(!match)return close();
  const prefix=match[1];
  const token=cm.getTokenAt(cursor);
  if(!header && token.type && /string|comment/.test(token.type))return close();
  const fromLine=Math.max(0,cursor.line-120), toLine=Math.min(cm.lastLine(),cursor.line+120);
  const nearby=header?'':cm.getRange({line:fromLine,ch:0},{line:toLine,ch:Infinity}).slice(0,16000);
  suggestions=getCompletions(language,prefix,nearby,header?'header':null);active=0;
  from={line:cursor.line,ch:cursor.ch-prefix.length};to=cursor;
  if(header && /^[>"]/.test(line.slice(cursor.ch))) to={line:cursor.line,ch:cursor.ch+1};
  if(header && before.includes('"')) suggestions=suggestions.map(([word,detail])=>[word,detail,word+'|"']);
  if(!suggestions.length)return close();render();
 }
 const onChanges=(_cm,changes)=>{
   if(changes.some(c=>c.origin==='complete'||c.origin==='setValue')){close();return;}
   clearTimeout(timer);timer=setTimeout(()=>update(),75);
 };
 const onCursor=()=>{if(!dropdown.hidden){clearTimeout(timer);timer=setTimeout(()=>update(),100)}};
 const onBlur=()=>{clearTimeout(timer);timer=setTimeout(()=>{if(!dropdown.matches(':hover'))close()},150);};
 const keymap={
   'Ctrl-Space':()=>update(true),'Cmd-Space':()=>update(true),
   'Down':()=>{if(dropdown.hidden)return global.CodeMirror.Pass;active=(active+1)%suggestions.length;render();},
   'Up':()=>{if(dropdown.hidden)return global.CodeMirror.Pass;active=(active+suggestions.length-1)%suggestions.length;render();},
   'Enter':()=>{if(dropdown.hidden)return global.CodeMirror.Pass;pick(active);},
   'Tab':()=>{if(dropdown.hidden)return global.CodeMirror.Pass;pick(active);},
   'Esc':()=>{if(dropdown.hidden)return global.CodeMirror.Pass;close();}
 };
 cm.on('changes',onChanges);
 cm.on('cursorActivity',onCursor);
 cm.on('blur',onBlur);
 cm.on('scroll',close);
 cm.addKeyMap(keymap);
 window.addEventListener('resize',close);
 return {destroy(){
  clearTimeout(timer);
  cm.off('changes',onChanges);
  cm.off('cursorActivity',onCursor);
  cm.off('blur',onBlur);
  cm.off('scroll',close);
  cm.removeKeyMap(keymap);
  window.removeEventListener('resize',close);
  dropdown.remove();
 }};
}
global.RotSacAutocomplete={attach,getCompletions,langForFile};
})(window);
