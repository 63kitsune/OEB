// Moodle answer application. Input: [{number: "1", values: ["answer", ...]}, ...].
globalThis.OEBAssistant ||= {};
globalThis.OEBAssistant.applyAnswers = async function applyAnswers(answers) {
  const clean = value => (value || '').replace(/\s+/g, ' ').trim();
  const findOption = (options, value) => options.find(option => clean(option.textContent) === clean(value));
  const comparable = value => clean(value).toLocaleLowerCase().replace(/^[a-z][.)]\s*/i, '');
  const change = el => {
    el.dispatchEvent(new Event('input', {bubbles: true}));
    el.dispatchEvent(new Event('change', {bubbles: true}));
  };
  const write = (el, value) => { el.value = String(value); change(el); };
  const numericValue = (input, raw) => {
    const numbers = String(raw).replace(/−/g, '-').match(/[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[+-]?\d+)?/gi);
    if (numbers?.length !== 1) throw new Error('Expected one number.');
    const number = numbers[0];
    const dot = number.replace(',', '.');
    if (input.type === 'number') return dot;
    const comma = number.replace('.', ',');
    const probe = input.cloneNode();
    const accepts = value => {
      probe.value = value;
      return !probe.validity.patternMismatch;
    };
    if (!accepts(dot) && !accepts(comma)) throw new Error('Number does not match the field format.');
    if (!accepts(dot)) return comma;
    if (!accepts(comma)) return dot;
    const lang = input.closest('[lang]')?.lang;
    if (lang) {
      try { return new Intl.NumberFormat(lang).format(1.5).includes(',') ? comma : dot; }
      catch { /* Preserve the supplied separator for unknown locales. */ }
    }
    return number;
  };
  const setSelect = (select, answer) => {
    if (!select) throw new Error('Missing select control.');
    const option = findOption([...select.options].filter(o => o.value !== '' && !/^choose\.{0,3}$/i.test(clean(o.textContent))), answer);
    if (!option) throw new Error(`Option not found: ${answer}`);
    write(select, option.value);
  };
  const setMatchingChoice = (q, select, answer) => {
    setSelect(select, answer);
    // Drag-and-drop matching keeps a separate visible list beside its form control.
    const target = select.closest('tr')?.querySelector('ul.drop[data-selectname]');
    if (!target || target.dataset.selectname !== select.name) return;
    const existing = target.querySelector(':scope > li[data-id]');
    if (existing?.dataset.id === select.value && !target.querySelector('.placeholder')) return;
    const source = [...q.querySelectorAll('.answercontainer .dragdrop-choice[data-id]')]
      .find(choice => choice.dataset.id === select.value);
    if (!source) throw new Error('Matching choice is missing from the answer bank.');
    const item = source.cloneNode(true);
    item.removeAttribute('id');
    item.classList.remove('unplaced');
    item.classList.add('placed');
    target.replaceChildren(item);
  };
  const text = node => clean(node?.textContent);
  const choiceLabel = (q, input) => {
    const labelledBy = input.getAttribute('aria-labelledby');
    const label = (labelledBy && document.getElementById(labelledBy)) ||
      (input.id && q.querySelector(`[id="${CSS.escape(input.id)}_label"]`)) ||
      (input.id && [...q.querySelectorAll('label[for]')].find(el => el.htmlFor === input.id));
    if (!label) return '';
    const clone = label.cloneNode(true);
    clone.querySelectorAll('.answernumber, .accesshide, .visually-hidden').forEach(el => el.remove());
    return text(clone).replace(/^[a-z]\.[\s\u00a0]*/i, '');
  };
  const setRichText = (textarea, value) => {
    // Content scripts cannot normally access the page's TinyMCE JavaScript object. Moodle still
    // submits this textarea, so update it directly and mirror the result into TinyMCE's iframe.
    const iframe = document.getElementById(`${textarea.id}_ifr`) ||
      textarea.closest('.editor_atto, .editor_tiny, .felement')?.querySelector('iframe');
    const body = iframe?.contentDocument?.body;
    const editorDocument = body?.ownerDocument || textarea.ownerDocument;
    const paragraph = editorDocument.createElement('p');
    String(value).split(/\r?\n/).forEach((line, index) => {
      if (index) paragraph.append(editorDocument.createElement('br'));
      paragraph.append(editorDocument.createTextNode(line));
    });
    textarea.value = paragraph.outerHTML;
    if (body) {
      body.replaceChildren(paragraph);
      body.dispatchEvent(new Event('input', {bubbles: true}));
      body.dispatchEvent(new Event('change', {bubbles: true}));
    }
    change(textarea);
  };
  const setMarkerAnswers = (q, values) => {
    const fields = [...q.querySelectorAll('.ddform input.choices')];
    const background = q.querySelector('.droparea img.dropbackground');
    if (!fields.length || !background) throw new Error('Marker response controls are missing.');
    if (values.length !== fields.length) throw new Error('Marker count differs.');
    const width = background.naturalWidth || background.width;
    const height = background.naturalHeight || background.height;
    const parsed = values.map((value, index) => {
      const points = String(value).split(';').map(part => {
        const match = part.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
        if (!match) throw new Error(`Marker ${index + 1} must use x,y coordinates.`);
        const x = Math.round(Number(match[1]));
        const y = Math.round(Number(match[2]));
        if (x < 0 || y < 0 || (width && x >= width) || (height && y >= height)) {
          throw new Error(`Marker ${index + 1} is outside the ${width}×${height} image.`);
        }
        return {x, y};
      });
      const max = Number([...fields[index].classList].find(name => /^noofdrags\d+$/.test(name))?.replace('noofdrags', '')) || 1;
      if (points.length > max) throw new Error(`Marker ${index + 1} has too many placements.`);
      return points;
    });

    q.querySelectorAll('.oeb-ai-marker').forEach(marker => marker.remove());
    const droparea = q.querySelector('.droparea');
    parsed.forEach((points, index) => {
      write(fields[index], points.map(point => `${point.x},${point.y}`).join(';'));
      const choice = [...fields[index].classList].find(name => /^choice\d+$/.test(name));
      const source = choice && q.querySelector(`.draghomes .marker.${choice}.dragplaceholder, .dd-original .marker.${choice}`);
      points.forEach(point => {
        const marker = document.createElement('span');
        marker.className = 'marker oeb-ai-marker';
        marker.title = `AI placement: ${text(source) || `Marker ${index + 1}`}`;
        marker.setAttribute('aria-label', marker.title);
        marker.style.cssText = `position:absolute;left:${point.x / (width || 1) * 100}%;top:${point.y / (height || 1) * 100}%;z-index:5;pointer-events:none;`;
        const icon = source?.querySelector('img')?.cloneNode(true);
        if (icon) marker.append(icon);
        else marker.textContent = '⊕';
        droparea.append(marker);
      });
    });
  };
  const results = [];
  const nodes = globalThis.OEBAssistant.questionNodes();
  for (const entry of answers) {
    const q = nodes.find((node, i) => text(node.querySelector('.info .qno')) === String(entry.number) ||
      (!node.querySelector('.info .qno') && String(i + 1) === String(entry.number)));
    if (!q) { results.push({number: entry.number, status: 'skipped', reason: 'Question not on page.'}); continue; }
    const values = entry.values;
    try {
      if (!Array.isArray(values) || !values.length) throw new Error('No answer supplied.');
      const skipped = [];
      const fillFields = (fields, fill) => {
        fields.forEach((field, i) => {
          try {
            if (values[i] == null || values[i] === '') throw new Error('No answer supplied.');
            fill(field, i);
          } catch (error) {
            skipped.push({field: i + 1, reason: error.message});
          }
        });
        if (skipped.length) {
          results.push({number: entry.number, status: skipped.length === fields.length ? 'skipped' : 'partial', skipped});
        }
      };
      const rows = globalThis.OEBAssistant.statementRows(q);
      const unit = q.querySelector('.answer select[name$="_unit"]');
      const blanks = globalThis.OEBAssistant.clozeBlanks(q);
      if (blanks.length && (q.matches('.multianswer') || q.querySelector('[name*="_sub"]') || q.matches('.formulation'))) {
        fillFields(blanks, (blank, i) => {
          const value = values[i];
          const choices = [...blank.querySelectorAll('input[type="radio"], input[type="checkbox"]')]
            .filter(input => input.value !== '-1');
          if (choices.length) {
            const wanted = Array.isArray(value) ? value : [value];
            const selected = wanted.map(label => choices.find(input =>
              comparable(choiceLabel(q, input)) === comparable(label)));
            if (selected.includes(undefined) || (choices[0].type === 'radio' && selected.length !== 1)) {
              throw new Error('Invalid choice for blank ' + (i + 1));
            }
            for (const input of choices) {
              if (input.type === 'checkbox' ? input.checked !== selected.includes(input) :
                selected.includes(input) && !input.checked) input.click();
            }
            return;
          }
          const select = blank.querySelector('select');
          const input = blank.querySelector('input[type="text"], input[type="number"], textarea');
          const option = select && findOption([...select.options].filter(o => o.value !== ''), value);
          if (select ? !option : !input) throw new Error('Invalid blank ' + (i + 1));
          if (select) return write(select, option.value);
          if (input.disabled || input.readOnly) throw new Error('Field is locked.');
          const paragraph = blank.closest('p, li');
          const previous = paragraph?.previousElementSibling;
          const context = [previous?.querySelector('input, select, textarea') ? '' : previous?.textContent, paragraph?.textContent].join(' ');
          const numeric = Array.isArray(value) || input.matches('[type="number"], [inputmode="decimal"], [inputmode="numeric"]') ||
            /\b(numerical|numeric|accepted error)\b/i.test(context);
          write(input, numeric ? numericValue(input, Array.isArray(value) ? value[0] : value) : value);
        });
      } else if (rows.length) {
        fillFields(rows, (row, i) => {
          const headers = row.closest('table').tHead?.rows[0]?.cells;
          const choice = [...row.querySelectorAll('input[type="radio"]')].find(input =>
            comparable(text(headers?.[input.closest('td').cellIndex])) === comparable(values[i]));
          if (!choice || choice.disabled) throw new Error('Invalid choice for statement ' + (i + 1));
          if (!choice.checked) choice.click();
        });
      } else if (unit && q.querySelector('.answer input:is([type="text"],[type="number"])')) {
        const input = q.querySelector('.answer input:is([type="text"],[type="number"])');
        fillFields([input, unit], (field, i) => {
          if (i === 0) write(field, numericValue(field, values[i]));
          else setSelect(field, values[i]);
        });
      } else if (q.matches('.multichoice, .truefalse') || q.querySelector('.answer input[type="radio"], .answer input[type="checkbox"]')) {
        const controls = [...q.querySelectorAll('.answer input[type="radio"], .answer input[type="checkbox"]')]
          .filter(input => input.value !== '-1');
        const pairs = controls.map(input => {
          return {input, label: choiceLabel(q, input)};
        });
        if (controls[0]?.type === 'radio' && values.length !== 1) throw new Error('Expected one option.');
        const selected = values.map(value => {
          const wanted = comparable(value);
          const byText = pairs.find(pair => comparable(pair.label) === wanted);
          if (byText) return byText.input;
          const letter = String(value).trim().match(/^([a-z])[.)]?$/i)?.[1]?.toLowerCase();
          return letter ? pairs[letter.charCodeAt(0) - 97]?.input : undefined;
        });
        if (selected.some(input => !input)) throw new Error('An option did not match the page.');
        if (controls[0]?.type === 'checkbox') {
          for (const {input} of pairs) if (input.checked !== selected.includes(input)) input.click();
        } else {
          selected[0].click();
          if (!selected[0].checked) {
            selected[0].checked = true;
            change(selected[0]);
          }
        }
      } else if (q.classList.contains('ordering')) {
        const list = q.querySelector('.sortablelist');
        const items = [...(list?.querySelectorAll('.sortableitem') || [])];
        if (!list || values.length !== items.length) throw new Error('Ordering list length differs.');
        const remaining = [...items];
        const ordered = values.map(value => {
          const index = remaining.findIndex(item => text(item.querySelector('[data-itemcontent]')) === clean(value));
          if (index < 0) throw new Error(`Ordering item not found: ${value}`);
          return remaining.splice(index, 1)[0];
        });
        const hidden = q.querySelector('input[type="hidden"][name*="_response_"]');
        if (!hidden) throw new Error('Ordering response field missing.');
        ordered.forEach(item => list.append(item));
        write(hidden, ordered.map(item => item.id).join(','));
      } else if (q.matches('.match, .randomsamatch') || q.querySelector('.answer tr .text + .control select')) {
        const selects = [...q.querySelectorAll('.answer tr .control select')];
        fillFields(selects, (select, i) => setMatchingChoice(q, select, values[i]));
      } else if (q.classList.contains('gapselect')) {
        const selects = [...q.querySelectorAll('.qtext .control select')];
        fillFields(selects, (select, i) => setSelect(select, values[i]));
      } else if (q.classList.contains('ddmarker') || q.querySelector('.ddarea img.dropbackground, .ddform input.choices')) {
        setMarkerAnswers(q, values);
      } else if (q.classList.contains('ddwtos') || q.querySelector('input.placeinput')) {
        const drops = [...q.querySelectorAll('.qtext .drop')];
        const tokens = [...q.querySelectorAll('.answercontainer .draghome.unplaced, .qtext .draghome.placed')];
        const home = token => {
          const group = [...token.classList].find(c => /^group\d+$/.test(c));
          const choice = [...token.classList].find(c => /^choice\d+$/.test(c));
          return q.querySelector(`.answercontainer .dragplaceholder.${group}.${choice}`);
        };
        const moves = new Map();
        const claimed = new Set();
        for (const [i, drop] of drops.entries()) {
          const place = [...drop.classList].find(c => /^place\d+$/.test(c));
          const group = [...drop.classList].find(c => /^group\d+$/.test(c));
          const field = q.querySelector(`input.placeinput.${place}.${group}`);
          const current = q.querySelector(`.qtext .draghome.placed.in${place}`);
          const matches = el => el.classList.contains(group) && text(el) === clean(values[i]);
          if (!field || field.disabled || !values[i] || (current && !home(current))) continue;
          let token = current && matches(current) ? current : tokens.find(el => matches(el) && !claimed.has(el) && (el.classList.contains('unplaced') || !el.classList.contains('infinite')));
          if (!token || !home(token)) continue;
          if (token.classList.contains('infinite') && token !== current) {
            token = token.cloneNode(true);
            token.removeAttribute('id');
          }
          if (claimed.has(token)) continue;
          claimed.add(token);
          moves.set(i, {drop, place, field, current, token});
        }
        // Keep skipped slots intact, including when another slot requests their word.
        let changed;
        do {
          changed = false;
          const movable = new Set([...moves.values()].map(move => move.current));
          for (const [i, {token, current}] of moves) {
            if (token !== current && token.classList.contains('placed') && !movable.has(token)) {
              moves.delete(i);
              changed = true;
            }
          }
        } while (changed);
        // Return displaced words first so swaps never depend on drop order.
        for (const {current, token, place} of moves.values()) {
          if (!current || current === token) continue;
          const placeholder = home(current);
          placeholder.classList.remove('active');
          current.classList.remove('placed', 'in' + place);
          current.classList.add('unplaced');
          current.removeAttribute('tabindex');
          if (current.classList.contains('infinite')) current.remove();
          else placeholder.after(current);
        }
        fillFields(drops, (_, i) => {
          const move = moves.get(i);
          if (!move) throw new Error('Drag option unavailable.');
          const {drop, place, field, token, current} = move;
          // Moodle displays the empty slot only while it has the active class.
          drop.classList.remove("active");
          if (token !== current) {
            if (!token.classList.contains('infinite')) home(token).classList.add('active');
            token.classList.remove('unplaced');
            token.classList.add('placed', 'in' + place);
            token.tabIndex = 0;
            drop.after(token);
          }
          const desired = [...token.classList].find(c => /^choice\d+$/.test(c)).slice(6);
          if (field.value !== desired) write(field, desired);
        });
      } else {
        const inputs = [...q.querySelectorAll('.formulation input[type="text"], .formulation input[type="number"], .formulation textarea')];
        const selects = [...q.querySelectorAll('.formulation select')];
        if (inputs.length) {
          fillFields(inputs, (input, i) => {
            if (input.tagName === 'TEXTAREA' && input.dataset.fieldtype === 'editor') {
              setRichText(input, values[i]);
            } else if (q.matches('.numerical, .calculated, .calculatedsimple') || input.type === 'number') {
              write(input, numericValue(input, values[i]));
            } else write(input, values[i]);
          });
        } else if (selects.length) {
          fillFields(selects, (select, i) => setSelect(select, values[i]));
        } else throw new Error('This question type is unsupported.');
      }
      if (!skipped.length) results.push({number: entry.number, status: 'filled'});
    } catch (error) {
      results.push({number: entry.number, status: 'skipped', reason: error.message});
    }
  }
  return results;
};
