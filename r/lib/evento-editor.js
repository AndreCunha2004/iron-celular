// Editor de evento (uma nota em wiki/Agenda/), usado pela Agenda e pela Rotina.
// eventEditor({ api, org, ev, date, startTime, repete, onDone }) -> <form>
//   ev: evento existente ou null (novo); onDone(dadosSalvos | null) depois de salvar, apagar ou cancelar.
import { h } from './dom.js';
import { CATEGORIES, isRoutine, mesclarEvento } from './organizador.js';
import { perguntarConflito } from './mesclar.js'; // M103
import { umaVez } from './uma-vez.js'; // M103
import { REPETE, REPETE_LABEL } from './recorrencia.js';

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

function field(label, control) {
  return h('label', { class: 'field' }, h('span', { text: label }), control);
}

function sw(label, checked) {
  const cb = h('input', { type: 'checkbox', checked: checked ? true : null });
  return { cb, el: h('label', { class: 'switch' }, cb, h('span', { class: 'track' }), h('span', { text: label })) };
}

export function eventEditor({ api, org, ev = null, date, startTime = null, endTime = null, repete = 'nao', onDone }) {
  const D = api.dates;
  const isNew = !ev;
  const base = ev || {
    titulo: '', data: date, inicio: startTime || '09:00', fim: endTime || null, dia_todo: false, // M44: arrastar na grade traz o fim
    repete, ate: null, pular_feriados: repete !== 'nao', categoria: null, local: null, obs: '', calendario: null,
  };
  const endDefault = base.fim || (base.inicio ? hhmm(Math.min((D.parseTime(base.inicio) ?? 540) + 60, 23 * 60 + 59)) : '10:00');

  const titulo = h('input', { class: 'input', type: 'text', value: base.titulo, placeholder: 'Ex.: Consulta, Prova de Compiladores' });
  const data = h('input', { class: 'input', type: 'date', value: base.data });
  const allDay = sw('Dia todo', base.dia_todo);
  const inicio = h('input', { class: 'input', type: 'time', value: base.inicio || '09:00' });
  const fim = h('input', { class: 'input', type: 'time', value: endDefault });
  const rep = h('select', { class: 'input' }, REPETE.map((r) => h('option', { value: r, selected: base.repete === r ? true : null, text: REPETE_LABEL[r] })));
  const ate = h('input', { class: 'input', type: 'date', value: base.ate || '' });
  const pular = sw('Pular feriados', base.pular_feriados);
  // M50 (0.16): "A confirmar" (ainda não sei se vou). Só no compromisso único; numa série, cada data é marcada nos botões.
  const maybe = sw('A confirmar (ainda não sei se vou)', !!(ev && ev.aConfirmar && ev.aConfirmar.has(ev.data)));
  const categoria = h('select', { class: 'input' }, [['', 'Sem categoria'], ...CATEGORIES.map((c) => [c.id, c.label])]
    .map(([v, label]) => h('option', { value: v, selected: (base.categoria || '') === v ? true : null, text: label })));
  // M7: pessoal × corporativo. Sugestão pela categoria (estágio/timenow → corporativo) até o André escolher.
  const CORP = new Set(['estagio', 'timenow', 'trabalho']);
  const suggest = () => (CORP.has(categoria.value) ? 'corporativo' : 'pessoal');
  const calendario = h('select', { class: 'input' }, [['pessoal', 'Pessoal'], ['corporativo', 'Corporativo'], ['ambos', 'Ambos (aparece nos dois)']]
    .map(([v, label]) => h('option', { value: v, text: label })));
  calendario.value = base.calendario || suggest();
  let calTouched = !!(ev && ev.calendarioSet);
  calendario.addEventListener('change', () => { calTouched = true; });
  categoria.addEventListener('change', () => { if (!calTouched) calendario.value = suggest(); });
  const local = h('input', { class: 'input', type: 'text', value: base.local || '', placeholder: 'Opcional' });
  const obs = h('textarea', { class: 'input', rows: '3', placeholder: 'Observação (vira o corpo da nota)' });
  obs.value = base.obs || '';

  // 0.17.3: Alerta + Segundo alerta (como no iPhone). Guardado no IRON (config agendaAlertas), não na nota:
  // assim vale também para os compromissos do Outlook, que são só leitura. "Padrão" = o das Configurações › Avisos.
  const ALERTS = [['pad', 'Padrão'], ['-1', 'Nenhum'], ['0', 'Na hora'], ['5', '5 min antes'], ['10', '10 min antes'], ['15', '15 min antes'], ['30', '30 min antes'], ['60', '1 h antes'], ['120', '2 h antes'], ['1440', '1 dia antes']];
  const alertSel = () => h('select', { class: 'input' }, ALERTS.map(([v, label]) => h('option', { value: v, text: label })));
  const alert1 = alertSel();
  const alert2 = alertSel();
  let padrao = [30];
  let overrides = {};
  let alertsLoaded = false; // M91: sem a escolha lida, salvar não mexe nos alertas
  Promise.all([api.config.get('agendaAlertaPadrao').catch(() => [30]), api.config.get('agendaAlertas').catch(() => ({}))]).then(([p, o]) => {
    padrao = Array.isArray(p) ? p : [30];
    overrides = o && typeof o === 'object' ? o : {};
    alertsLoaded = true;
    const own = ev && Array.isArray(overrides[ev.path]) ? overrides[ev.path] : null;
    alert1.options[0].text = `Padrão (${padrao.length ? ALERTS.find(([v]) => v === String(padrao[0]))?.[1] || `${padrao[0]} min antes` : 'nenhum'})`;
    if (own) { alert1.value = own.length ? String(own[0]) : '-1'; alert2.value = own.length > 1 ? String(own[1]) : '-1'; } else alert2.value = padrao.length > 1 ? String(padrao[1]) : '-1';
    alert2.disabled = alert1.value === 'pad';
  });
  // "Padrão" leva os dois alertas do padrão; escolher outro libera o segundo.
  alert1.addEventListener('change', () => {
    alert2.disabled = alert1.value === 'pad';
    if (alert1.value === 'pad') alert2.value = padrao.length > 1 ? String(padrao[1]) : '-1';
  });
  const saveAlerts = async (path) => {
    if (!path || !alertsLoaded) return;
    const current = (await api.config.get('agendaAlertas')) || {}; // M91: o store já levou a chave se a nota foi renomeada
    const next = { ...current };
    if (alert1.value === 'pad') delete next[path];
    else next[path] = [...new Set([Number(alert1.value), Number(alert2.value)].filter((m) => m >= 0))];
    if (JSON.stringify(next) !== JSON.stringify(current)) await api.config.set('agendaAlertas', next);
  };

  const timeRow = h('div', { class: 'ev-row' }, field('Início', inicio), field('Fim', fim));
  const repeatRow = h('div', { class: 'ev-row' }, field('Até (vazio = sem fim)', ate), h('div', { class: 'field ev-switch-cell' }, pular.el));
  const where = h('p', { class: 'small muted ev-where' });
  const sync = () => {
    timeRow.hidden = allDay.cb.checked;
    repeatRow.hidden = rep.value === 'nao';
    maybe.el.hidden = rep.value !== 'nao';
    where.textContent = isRoutine({ repete: rep.value })
      ? 'Repete toda semana: aparece na visão Rotina da Agenda (e na Semana com ↻ Rotina), não no Mês.'
      : 'Aparece no calendário da Agenda.';
  };
  allDay.cb.addEventListener('change', sync);
  rep.addEventListener('change', sync);
  sync();

  const fail = (msg, el) => { api.ui.toast(msg, { type: 'error' }); if (el) el.focus(); };

  const coletar = () => {
    const dia_todo = allDay.cb.checked;
    const r = rep.value;
    return {
      titulo: titulo.value.trim(),
      data: data.value,
      inicio: dia_todo ? null : inicio.value,
      fim: dia_todo || !fim.value ? null : fim.value,
      dia_todo,
      repete: r,
      ate: r !== 'nao' && ate.value ? ate.value : null,
      pular_feriados: r !== 'nao' && pular.cb.checked,
      categoria: categoria.value || null,
      local: local.value.trim() || null,
      calendario: calendario.value,
      obs: obs.value.trim(),
      ...(r === 'nao' ? { aConfirmar: maybe.cb.checked } : {}), // M50
    };
  };
  const inicial = coletar(); // M103 (D6): para saber o que o André mudou e o que mudou na nota

  const save = umaVez(async () => { // M103 (D24)
    const t = titulo.value.trim();
    if (!t) return fail('Escreva o título do evento.', titulo);
    if (!D.fromISO(data.value)) return fail('Escolha a data.', data);
    const dia_todo = allDay.cb.checked;
    if (!dia_todo) {
      const a = D.parseTime(inicio.value);
      const b = D.parseTime(fim.value);
      if (a === null) return fail('Escolha a hora de início.', inicio);
      if (b !== null && b <= a) return fail('O fim precisa ser depois do início.', fim);
    }
    const r = rep.value;
    if (r !== 'nao' && ate.value && ate.value < data.value) return fail('"Até" precisa ser depois da data.', ate);
    const next = coletar();
    const agora = ev && (org.events || []).find((e) => e.path === ev.path);
    if (agora && !(await perguntarConflito(api.ui, mesclarEvento(ev, inicial, next, agora).conflitos,
      { titulo: 'título', data: 'data', inicio: 'horário', repete: 'repetição', categoria: 'categoria', local: 'local', calendario: 'calendário', aConfirmar: 'a confirmar', obs: 'observação' }))) return;
    try {
      const rel = await org.saveEvent(ev, next, { inicial });
      await saveAlerts(rel || ev?.path).catch((err) => api.ui.toast(`Alerta não salvo: ${err.message}`, { type: 'error' }));
      api.ui.toast(isNew ? 'Evento criado.' : 'Evento salvo.', { type: 'ok' });
      onDone(next);
    } catch (err) {
      api.ui.toast(err.message, { type: 'error' });
      org.reload();
    }
  });

  const remove = async () => {
    const yes = await api.ui.confirm({
      title: 'Apagar este evento?',
      message: `"${ev.titulo}"${ev.repete !== 'nao' ? ' e todas as repetições' : ''}. A nota vai para a Lixeira do Windows.`,
      confirmLabel: 'Apagar', danger: true,
    });
    if (!yes) return;
    try {
      await org.deleteEvent(ev);
      api.ui.toast('Evento apagado.', { type: 'ok' });
      onDone(null);
    } catch (err) {
      api.ui.toast(err.message, { type: 'error' });
    }
  };

  const form = h('form', { class: 'card ev-editor', onSubmit: (e) => { e.preventDefault(); save(); } },
    h('h1', { class: 'display', text: isNew ? (isRoutine(base) ? 'Nova atividade da rotina' : 'Novo evento') : 'Editar evento' }),
    !isNew && ev.repete !== 'nao' ? h('p', { class: 'small muted', text: 'As mudanças valem para todas as repetições deste evento.' }) : null,
    field('Título', titulo),
    h('div', { class: 'ev-row' }, field(isRoutine(base) ? 'Começa em' : 'Data', data), h('div', { class: 'field ev-switch-cell' }, allDay.el)),
    timeRow,
    h('div', { class: 'ev-row' }, field('Repete', rep), field('Categoria', categoria)),
    repeatRow,
    where,
    h('div', { class: 'ev-row' }, field('Calendário', calendario), field('Local', local)),
    h('div', { class: 'field ev-switch-cell' }, maybe.el),
    h('div', { class: 'ev-row' }, field('Alerta', alert1), field('Segundo alerta', alert2)),
    field('Observação', obs),
    h('footer', { class: 'ev-foot' },
      isNew ? h('span') : h('div', { class: 'ev-foot-left' },
        h('button', { class: 'btn btn-danger', type: 'button', text: 'Apagar', onClick: remove }),
        h('button', { class: 'btn btn-ghost', type: 'button', text: 'Abrir no Obsidian', onClick: () => api.vault.openInObsidian(ev.path).catch((err) => api.ui.toast(err.message, { type: 'error' })) })),
      h('div', { class: 'ev-foot-right' },
        h('button', { class: 'btn btn-ghost', type: 'button', text: 'Cancelar', onClick: () => onDone(null) }),
        h('button', { class: 'btn btn-primary', type: 'submit', text: 'Salvar' }))));
  queueMicrotask(() => titulo.focus());
  return form;
}
