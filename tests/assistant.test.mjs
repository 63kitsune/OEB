import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {askWithFallback, PROVIDERS, validateProviderAccount} from '../source/assistant/providers.js';

const statements = [
  'Closed questions allow for the error-free measurement of knowledge and competencies',
  'Closed questions often measure pure recognition and fact knowledge',
  'An advantage of closed questions is the objective and economical scoring',
  'Open questions allow evaluating derivations and intermediate steps',
  'Closed questions more easily allow the assessment of complex competencies (e.g., creation)'
];
const fixture = `
<div class="que multichoice"><div class="formulation"><div class="qtext">Appeals against Online-Exams<br>Are appeals against online-exams possible?</div>
<div class="answer">${['yes','no'].map((v,i)=>`<input type="radio" name="choice" value="${i}" aria-labelledby="label${i}"><div id="label${i}">${v}</div>`).join('')}</div>
<input type="radio" name="choice" value="-1" checked></div></div>
<div class="formulation"><div class="qtext"><p>The question type "Essay" allows to collect free text answers directly in Moodle. Optionally, a response template for students or information for the graders can be provided. The submitted responses have to be evaluated by hand or with external tools.</p><b>Define the concept "force" according to Newton in three sentences at most.</b></div>
<div class="answer"><textarea class="qtype_essay_plain"></textarea></div></div>
<div class="que numerical"><div class="formulation"><div class="qtext">The question type "Numerical" allows to collect numerical answers. Optionally, an accepted error range can be specified (e.g., all answers deviating less than 500 from the actual value are evaluated as correct). The question type can also deal with different units of measurement.<p>How deep is the deepest part of the ocean (accepted error: 500 meters)?</p></div>
<span class="answer"><input type="text"><select name="q24120:4_unit"><option value="">Choose...</option><option>m</option><option>km</option></select></span></div></div>
<div class="formulation"><div class="qtext">Open questions (e.g., essay questions) differ from closed questions (e.g., Multiple-Choice questions) in that the answer alternatives are "open", i.e. not predefined. What advantages and disadvantages do these formats have?</div>
<table><thead><tr><th>True</th><th>False</th></tr></thead><tbody>${statements.map((s,i)=>`<tr class="qtype_mtf_row"><td><input type="radio" name="row${i}" value="1"></td><td><input type="radio" name="row${i}" value="2"></td><td class="optiontext">${s}</td></tr>`).join('')}</tbody></table></div>`;

function browserRun(answers, markup = fixture) {
  const dir = mkdtempSync(join(tmpdir(), 'oeb-test-'));
  try {
    const file = join(dir,'fixture.html');
    const scripts = ['extract','apply'].map(name=>readFileSync(new URL('../source/assistant/'+name+'.js',import.meta.url),'utf8')).join('\n');
    writeFileSync(file, markup + `<script>${scripts}
    (async()=>{
      const questions = await OEBAssistant.extractQuestions();
      let keys = 0;
      document.addEventListener('keydown', () => keys++);
      const results = await OEBAssistant.applyAnswers(${JSON.stringify(answers).replaceAll('<','\\u003c')});
      const values = [...document.querySelectorAll('input:checked,textarea,input[type=text],select')].map(el=>el.value);
      const drag = {
        keys,
        visibleGaps: [...document.querySelectorAll('.drop')].filter(el=>el.getClientRects().length).length,
        words: [...document.querySelectorAll('.drop + .placed')].map(el=>el.textContent),
        fields: [...document.querySelectorAll('.placeinput')].map(el=>el.value),
        active: [...document.querySelectorAll('.dragplaceholder.active')].map(el=>el.textContent)
      };
      const targets = [...document.querySelectorAll('ul[data-selectname]')].map(el=>el.textContent.trim());
      const bank = document.querySelectorAll('.answercontainer .dragdrop-choice.unplaced').length;
      document.body.textContent=encodeURIComponent(JSON.stringify({questions,results,values,drag,targets,bank}));
    })()</script>`);
    const html = execFileSync('chromium',['--headless','--disable-gpu','--user-data-dir='+dir,'--dump-dom',pathToFileURL(file).href],{encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:15000});
    return JSON.parse(decodeURIComponent(html.match(/<body>([^<]+)<\/body>/)[1]));
  } finally { rmSync(dir,{recursive:true,force:true}); }
}

test('Moodle choice, plain essay, numerical unit and MTF round trip', async t=>{
  if (!process.env.OEB_BROWSER_TEST) return t.skip('Set OEB_BROWSER_TEST=1 with Chromium installed');
  const {questions} = browserRun([]);
  assert.deepEqual(questions.map(q=>q.type), ['multichoice','essay','numerical','mtf']);
  assert.deepEqual(questions[0].options,['yes','no']);
  assert.deepEqual(questions[2].units,['m','km']);
  assert.deepEqual(questions[3].blanks.map(b=>b.prompt), statements);
  const answers = [['yes'],['A force changes momentum.'],['10935','m'],['False','True','True','True','False']].map((values,i)=>({number:String(i+1),values}));
  const result = browserRun(answers);
  assert.deepEqual(result.values,['0','A force changes momentum.','10935','m','2','1','1','1','2']);
  assert.ok(result.results.every(r=>r.status==='filled'));
});

test('Groq response keeps skipped questions aligned and normalizes scalar values', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{message: {content: JSON.stringify({answers: [null, 'Essay', [11000, 'm'], [false, true]]})}}]
  }));
  const questions = ['multichoice', 'essay', 'numerical', 'mtf'].map((type, i) => ({number: String(i+1), type}));
  const {answers} = await askWithFallback([
    {provider: 'groq', model: 'openai/gpt-oss-120b', enabled: true, apiKey: 'mock'}
  ], questions);
  assert.deepEqual(answers, [
    {number: '2', values: ['Essay']},
    {number: '3', values: ['11000', 'm']},
    {number: '4', values: ['false', 'true']}
  ]);
});

test('mixed Moodle Cloze preserves all seven blanks and independent checkbox groups', async t => {
  if (!process.env.OEB_BROWSER_TEST) return t.skip('Set OEB_BROWSER_TEST=1 with Chromium installed');
  function group(tag, type, n, labels) {
    const controls = labels.map((label, i) => {
      const name = 'q24120:12_sub' + n + (type === 'radio' ? '_answer' : '_choice' + i);
      const id = name + '_' + i;
      const control = `<input type="${type}" name="${name}" id="${id}" value="${label}">
        <label for="${id}">${label}</label>`;
      return tag === 'table' ? '<td>' + control + '</td>' : control;
    }).join('');
    return `<${tag} class="answer">${tag === 'table' ? '<tr>'+controls+'</tr>' : controls}</${tag}>`;
  }
  const markup = `<div class="formulation">
    Netherlands: <span class="subquestion"><select name="q24120:12_sub1_answer"><option value=""></option><option>Oslo</option><option>Amsterdam</option></select></span>
    Poland: ${group('fieldset','radio',2,['Warsaw','Riga'])}
    Finland: ${group('fieldset','radio',3,['Helsinki','Oslo'])}
    Asia: ${group('table','checkbox',4,['Bulgaria','Afghanistan','India','Angola'])}
    South America: ${group('div','checkbox',5,['Bolivia','Guinea','Guyana','Cameroon'])}
    Switzerland: <span class="subquestion"><input type="text"></span>
    Population: <span class="subquestion"><input type="text"></span>
    <div class="im-controls"><button>Check</button></div></div>`;
  const {questions} = browserRun([], markup);
  assert.equal(questions[0].type, 'multianswer');
  assert.deepEqual(questions[0].blanks.map(b=>b.type), ['select','radio','radio','checkbox','checkbox','text','text']);
  assert.deepEqual(questions[0].blanks[3].options, ['Bulgaria','Afghanistan','India','Angola']);
  assert.match(questions[0].question, /Asia: \[answer 4\].*Population: \[answer 7\]/);
  let content = '{"answers":[["Amsterdam","Warsaw","Helsinki",["Afghanistan","India"],["Bolivia","Guyana"],"Bern","7.4"]]]}';
  const values = ['Amsterdam' ,'Warsaw','Helsinki',['Afghanistan','India'],['Bolivia','Guyana'],'Bern','7.4'];
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{message: {content}}]
  }));
  const {answers} = await askWithFallback([{provider:'groq',model:'openai/gpt-oss-120b',enabled:true,apiKey:'mock'}], questions);
  const result = browserRun(answers, '<div class="que multianswer">'+markup+'</div>');
  assert.equal(result.results[0].status,'filled');
  assert.deepEqual(result.values, values.flat().map(String));
  content = '{"answers":[["Amsterdam","Warsaw","Helsinki",["India","Afghanistan"],["Guyana","Bolivia"],"Bern",["7.5","billion"]]]}';
  const replay = await askWithFallback([{provider:'groq',model:'openai/gpt-oss-120b',enabled:true,apiKey:'mock'}], questions);
  const recovered = browserRun(replay.answers, markup);
  assert.equal(recovered.results[0].status, 'filled');
  assert.deepEqual(recovered.values, [...values.flat().slice(0,-1), '7.5']);
  content = '{"answers":[["Amsterdam"],["Warsaw"],["Helsinki"],["Afghanistan","India"],["Bolivia","Guyana"],["Bern"],["7.5"]]}';
  const split = await askWithFallback([{provider:'groq',model:'openai/gpt-oss-120b',enabled:true,apiKey:'mock'}], questions);
  assert.deepEqual(split.answers, [{number: '1', values: [...values.slice(0,-1), '7.5']}]);
  const updated = browserRun(split.answers, markup.replace('Population: <span class="subquestion"><input', 'Population: <span class="subquestion"><input value="7.4"'));
  assert.deepEqual(updated.values, recovered.values);
  assert.equal(updated.results[0].status, 'filled');
  answers[0].values[4] = ['Not an option'];
  const invalid = browserRun(answers, markup);
  assert.equal(invalid.results[0].status, 'partial');
  assert.equal(invalid.results[0].skipped[0].field, 5);
  assert.deepEqual(invalid.values, ['Amsterdam','Warsaw','Helsinki','Afghanistan','India','Bern','7.4']);
});

test('answer recovery preserves valid brackets and rejects unrelated malformed JSON', async t => {
  let content = '{"answers":[["literal ]]}"]]}';
  t.mock.method(globalThis, 'fetch', async () => Response.json({choices: [{message: {content}}]}));
  const run = () => askWithFallback(
    [{provider:'groq',model:'openai/gpt-oss-120b',enabled:true,apiKey:'mock'}],
    [{number:'1',type:'essay'}]
  );
  assert.deepEqual((await run()).answers[0].values, ['literal ]]}']);
  for (content of ['{"answers":[["unfinished"', '{"answers":[["a",]]]}', '{"answers":[["a"]]]]}']) {
    await assert.rejects(run, /valid JSON/);
  }
  content = '{"answers":[["a"],["b"]]]}';
  await assert.rejects(run, /Expected one answer/);
});

test('numeric blanks honor field patterns and locale and skip ambiguous values', t => {
  if (!process.env.OEB_BROWSER_TEST) return t.skip('Set OEB_BROWSER_TEST=1 with Chromium installed');
  const markup = `<div class="que multianswer" lang="de"><div class="formulation">
    <p>City <span class="subquestion"><input type="text"></span></p>
    <p>Population (Numerical)</p><p><span class="subquestion"><input type="text"></span></p>
    <span class="subquestion"><input type="text" inputmode="decimal" pattern="[0-9]+[.][0-9]+"></span>
    <span class="subquestion"><input type="text" inputmode="numeric" value="keep"></span>
    <span class="subquestion"><input type="text" inputmode="decimal"></span>
    </div></div>`;
  const result = browserRun([{number:'1',values:['District 9','about 7.5 billion','2,4 m','1 or 2','−3.5 kg']}], markup);
  assert.deepEqual(result.values, ['District 9','7,5','2.4','keep','-3,5']);
  assert.equal(result.results[0].status, 'partial');
});

test('drag into text places words directly, swaps existing words and preserves skipped slots', t => {
  if (!process.env.OEB_BROWSER_TEST) return t.skip('Set OEB_BROWSER_TEST=1 with Chromium installed');
  const groups = [['sleeping','bright','dark'],['child','wild','mild'],['quake','shake','pie']];
  const slots = [1,2,2,3];
  function run(before, values) {
    const bank = groups.map((words,g)=>words.map((word,c)=>{
      const classes = `draghome group${g+1} choice${c+1}`;
      const used = before.includes(word);
      return `<span class="${classes} dragplaceholder${used?' active':''}">${word}</span>` +
        (used ? '' : `<span class="${classes} unplaced">${word}</span>`);
    }).join('')).join('');
    const drops = slots.map((g,i)=>{
      const c = groups[g-1].indexOf(before[i])+1;
      return `<span class="drop active place${i+1} group${g}">&nbsp;</span>` +
        (c ? `<span class="draghome placed inplace${i+1} group${g} choice${c}">${before[i]}</span>` : '');
    }).join('');
    const fields = slots.map((g,i)=>`<input type="hidden" class="placeinput place${i+1} group${g}" value="${groups[g-1].indexOf(before[i])+1}">`).join('');
    return browserRun([{number:'1',values}], `<style>.drop {display:none} .drop.active {display:inline-block}</style><div class="formulation"><div class="qtext">${drops}</div><div class="answercontainer">${bank}</div>${fields}</div>`);
  }
  const words = ['bright','child','mild','quake'];
  for (const before of [[], words, ['dark','mild','child','shake']]) {
    const {questions,drag,results} = run(before,words);
    assert.deepEqual(drag,{keys:0,visibleGaps:0,words,fields:['2','1','3','1'],active:words});
    assert.equal(results[0].status,'filled');
    assert.deepEqual(questions[0].blanks[1].options,groups[1]);
    assert.doesNotMatch(questions[0].question,/child|mild/);
  }
  const partial = run(words,['dark',null,'child','shake']);
  assert.deepEqual(partial.drag.words,['dark','child','mild','shake']);
  assert.equal(partial.results[0].status,'partial');
});

test('Kprim extracts the four statements and maps each answer to its column', t => {
  if (!process.env.OEB_BROWSER_TEST) return t.skip('Set OEB_BROWSER_TEST=1 with Chromium installed');
  const prompts = ['Negative points', 'Long alternatives', 'Avoid negations', 'Common misconceptions'];
  const markup = `<div class="formulation"><div class="qtext">Which issues should be considered?</div>
    <table class="generaltable qtype_kprime_generaltable">
    <thead><tr><th>True</th><th>False</th><td></td></tr></thead><tbody>
    ${prompts.map((prompt,i)=>`<tr>${[1,2].map(n=>`<td class="kprimeresponsebutton"><label><input type="radio" name="q24126:9_option${i}" value="${n}"></label></td>`).join('')}
    <td class="optiontext"><span class="optiontext">${prompt}</span></td></tr>`).join('')}
    </tbody></table></div>`;
  const result = browserRun([{number:'1',values:['False','False','True','True']}], markup);
  assert.equal(result.questions[0].type, 'mtf');
  assert.deepEqual(result.questions[0].blanks, prompts.map(prompt=>({prompt,options:['True','False']})));
  assert.deepEqual(result.values, ['2','2','1','1']);
});

test('drag matching immediately mirrors saved selections and keeps reusable choices', t => {
  if (!process.env.OEB_BROWSER_TEST) return t.skip('Set OEB_BROWSER_TEST=1 with Chromium installed');
  const gases = ['Nitrogen (N<sub>2</sub>)','Argon (Ar)','Oxygen (O<sub>2</sub>)','Carbon dioxide (CO<sub>2</sub>)'];
  const options = gases.map((g,i)=>`<option value="${i+1}">${g}</option>`).join('');
  const rows = ['20','0.04','78','1'].map((amount,i)=>`<tr>
    <td class="text dragdrop-question">${amount}%</td>
    <td class="control hiddenifjs"><select name="q24127:18_sub${i}"><option value="0">Choose...</option>${options}</select></td>
    <td class="control visibleifjs"><ul class="drop active" data-selectname="q24127:18_sub${i}">${i ? '<li class="placeholder">Drag answer here</li>' : '<li data-id="2">Argon (Ar)</li>'}</ul></td></tr>`).join('');
  const bank = gases.map((g,i)=>`<li data-id="${i+1}" class="draghome infinite dragdrop-choice unplaced"><p>${g}</p></li>`).join('');
  const markup = `<div class="formulation"><div class="qtext">Match gases</div><table class="answer">${rows}</table><div class="answercontainer"><ul>${bank}</ul></div></div>`;
  const values = ['Oxygen (O2)','Carbon dioxide (CO2)','Nitrogen (N2)','Argon (Ar)'];
  const result = browserRun([{number:'1',values}], markup);
  assert.equal(result.questions[0].type,'match');
  assert.deepEqual(result.values,['3','4','1','2']);
  assert.deepEqual(result.targets,values);
  assert.equal(result.bank,4);
});

test('xAI and Ollama providers are registered and validate cleanly', () => {
  assert.equal(PROVIDERS.xai.baseUrl, 'https://api.x.ai/v1');
  assert.equal(PROVIDERS.ollama.baseUrl, 'http://localhost:11434/v1');
  assert.doesNotThrow(() => validateProviderAccount({ provider: 'xai', apiKey: 'xai-test', model: 'grok-3-mini' }));
  assert.doesNotThrow(() => validateProviderAccount({ provider: 'ollama', apiKey: '', model: 'llama3.2' }));
});
