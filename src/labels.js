import config from "./config";

// Per-client UI language. DEFAULTS are the current Portuguese strings, so a
// client with no `labels` in its config (swplaces) renders byte-identically.
// brandon.js supplies a full English `labels` override. t(key) returns the
// client value when present, else the PT default. Values may be strings OR
// arrays (e.g. monthsShort, form option lists).
//
// NOTE: this is DISPLAY only. Stored data (statuses come from config; the notes
// storage format keeps its "[DD/MM/YYYY HH:mm]" / "· editada" tokens) is never
// translated — see notesFormat.js.
const DEFAULTS = {
  // ── Login ──
  login_title: "Entrar na conta",
  login_email: "Email",
  login_password: "Password",
  login_submit: "Entrar",
  login_submitting: "A entrar...",
  login_error: "Email ou password incorretos.",

  // ── Header / nav ──
  logout: "Sair",
  logout_title: "Sair da conta",

  // ── Notifications ──
  notif_title: "Notificações",
  notif_new_suffix: "novas",              // "{n} novas"
  notif_new_leads: "Novos leads",
  notif_mark_all: "Marcar todas como vistas",
  notif_upcoming: "Próximas reuniões",
  notif_allday: "Dia inteiro",
  notif_stale_suffix: "sem contacto há mais de 2 dias", // "{n} lead(s) …"
  notif_view_all: "Ver todos os leads",

  // ── Dashboard tab ──
  loading_leads: "A carregar leads…",
  stat_total: "Total Leads",
  week_suffix: "esta semana",             // "+{n} esta semana"
  stat_new: "Novos",
  stat_new_sub: "por contactar",
  stat_incontact: "Em contacto",
  stat_incontact_sub: "em progresso",
  stat_closed: "Fechados",
  stat_closed_sub: "este mês",
  chart_title: "Leads ao longo do tempo",
  chart_sub: "Últimos 14 dias",
  recent_title: "Leads recentes",
  view_all: "Ver todos →",

  // ── Leads tab ──
  search_label: "Pesquisar",
  search_ph: "Nome, email, estado, notas…",
  f_status: "Estado",
  f_classification: "Classificação",
  f_budget: "Orçamento",
  f_intention: "Intenção",
  f_area: "Zona",
  f_source: "Origem",
  f_period: "Período",
  f_contact: "Contacto",
  f_sort: "Ordenar",
  all_m: "Todos",                         // "all" (sentinel display)
  all_f: "Todas",
  unclassified: "Sem classificação",
  period_all: "Tudo",
  period_today: "Hoje",
  period_7d: "Últimos 7 dias",
  period_30d: "Últimos 30 dias",
  contact_all: "Todos",
  contact_phone: "Com telemóvel",
  contact_email: "Com email",
  contact_none: "Sem contacto válido",
  sort_recent: "Mais recentes primeiro",
  sort_old: "Mais antigos primeiro",
  new_lead: "+ Novo lead",
  empty_leads: "Nenhum lead encontrado.",

  // ── Next actions (per-lead task tracking) ──
  na_title: "Próxima ação",
  na_none: "Sem próxima ação — adicionar uma?",
  na_add: "+ Nova ação",
  na_field_title: "Título",
  na_title_ph: "ex. Ligar de volta, enviar imóveis",
  na_field_desc: "Descrição (opcional)",
  na_field_date: "Data",
  na_field_time: "Hora",
  na_create: "Adicionar ação",
  na_creating: "A adicionar…",
  na_save: "Guardar",
  na_cancel: "Cancelar",
  na_edit: "Editar",
  na_delete: "Eliminar",
  na_delete_confirm: "Eliminar esta ação?",
  na_complete: "Concluir",
  na_overdue: "Em atraso",
  na_today: "Hoje",
  na_card_title: "Ações",
  na_contact_log: "Registo de contactos",
  na_all_clear: "Tudo em dia ✓",
  na_error: "Não foi possível guardar a ação.",

  // ── Arquivar leads (esconder sem apagar) ──
  arch_archive: "Arquivar lead",
  arch_unarchive: "Desarquivar",
  arch_working: "A processar…",
  arch_hint: "Esconde das tuas listas — nada é apagado; desarquiva quando quiseres.",
  arch_archived_hint: "Este lead está arquivado — desarquiva para o repor nas listas.",
  arch_view: "Arquivados",
  arch_back_to_active: "Voltar aos ativos",
  arch_empty: "Nenhum lead arquivado.",
  arch_failed: "Não foi possível arquivar. Tenta de novo.",

  // ── Exportar CSV (leads) ──
  export_csv: "Exportar CSV",
  export_all: "Todos",
  export_filtered: "Filtrados",
  export_all_title: "Exportar todos os leads para CSV",
  export_filtered_title: "Exportar os leads filtrados para CSV",
  // Cabeçalhos das colunas do CSV
  csv_col_name: "Nome",
  csv_col_email: "Email",
  csv_col_phone: "Telefone",
  csv_col_campaign: "Origem/Campanha",
  csv_col_sources: "Todas as origens",
  csv_col_classification: "Classificação",
  csv_col_status: "Estado",
  csv_col_created: "Data de criação",
  csv_col_budget: "Orçamento",
  csv_col_intent: "Intenção",
  csv_col_area: "Zona",
  csv_col_notes: "Resumo",
  csv_col_manual_notes: "Notas",
  csv_col_source_content: "Conteúdo de origem",
  csv_col_source_url: "Link de origem",
  csv_col_username: "Utilizador",
  csv_col_id: "ID",

  // ── Quick actions / drawer contact buttons ──
  act_call: "Ligar",
  act_whatsapp: "WhatsApp",
  act_email: "Email",
  act_instagram: "Instagram",
  no_contact: "Sem contacto válido",

  // ── Lead drawer ──
  d_name: "Nome",
  d_email: "Email",
  d_phone: "Telefone",
  d_budget: "Orçamento",
  d_intention: "Intenção",
  d_area: "Zona",
  d_no_column: "sem coluna neste separador do Sheet",  // campo desativado (o tab não tem a coluna)
  d_name_derived: "derivado do email do lead (sem campo de nome)",  // nome só-leitura (sem coluna onde guardar)
  d_not_stored: "não guardado para este lead",  // campo só-leitura (este backend não tem onde o guardar)
  d_budget_ph: "ex. 1.5M pref 1.3",
  d_intention_ph: "ex. investir",
  d_area_ph: "ex. Quinta do Lago",
  d_status: "Estado",
  d_classification: "Classificação",
  d_summary: "Resumo da conversa",
  d_source_post: "Publicação de origem",
  d_view_shared: "📷 Ver publicação partilhada ↗",
  d_send_whatsapp: "💬 Enviar WhatsApp",
  d_delete: "🗑 Eliminar lead",
  d_deleting: "A eliminar…",
  d_delete_confirm: "Tens a certeza que queres eliminar este lead?",
  d_delete_failed: "Não foi possível eliminar o lead. Tenta novamente.",
  d_no_name: "Sem nome",
  save_saving: "A guardar…",
  save_saved: "Guardado ✓",
  save_auto: "As alterações guardam-se automaticamente.",
  save_failed: "Não foi possível guardar.",
  save_retry: "Tentar de novo",

  // ── Classification ──
  cls_A: "A — Quente",
  cls_B: "B — Morno",
  cls_C: "C — Frio",
  cls_clear: "Limpar",
  // Classificação sugerida (a partir da resposta do formulário) — sugere, nunca aplica sozinha
  cls_suggested: "Sugerido",
  cls_from_form: "da resposta do formulário",
  cls_apply: "Aplicar",
  cls_suggested_plural: "classificações sugeridas",   // "Aplicar {n} classificações sugeridas"
  cls_bulk_confirm: "Aplicar as classificações sugeridas?",
  cls_applied: "aplicadas",
  cls_skipped_nocol: "ignoradas (sem coluna de classificação)",

  // ── Notes history (DISPLAY only — storage tokens are NOT translated) ──
  notes_title: "Notas",
  notes_placeholder: "Escreve uma nota…",
  notes_add: "Adicionar nota",
  notes_no_date: "sem data",
  notes_edited: "editada",                // rendered as " · editada"; stored token unchanged
  notes_edit: "Editar",
  notes_delete: "Eliminar",
  notes_delete_confirm: "Eliminar esta nota?",
  notes_save: "Guardar",
  notes_cancel: "Cancelar",

  // ── New-lead modal ──
  nl_title: "Novo lead",
  nl_name: "Nome",
  nl_name_ph: "Nome do lead",
  nl_email: "Email",
  nl_email_ph: "email@exemplo.com",
  nl_phone: "Telefone",
  nl_phone_ph: "+351 ...",
  nl_budget: "Orçamento",
  nl_budget_ph: "ex. até 300k, 700k-900k",
  nl_intention: "Intenção",
  nl_zone: "Zona",
  nl_zone_ph: "ex. Aljezur, Lagos",
  nl_notes: "Notas",
  nl_notes_ph: "Contexto útil sobre o lead...",
  nl_create: "Criar lead",
  nl_creating: "A criar…",
  nl_cancel: "Cancelar",
  nl_err_name: "Indica o nome do lead.",
  nl_err_contact: "Indica pelo menos um contacto (email ou telefone).",
  nl_err_failed: "Não foi possível criar o lead. Tenta novamente.",
  nl_intention_opts: ["", "viver", "investir", "férias", "vender", "terreno", "outro"],

  // ── Follow-ups (Google Calendar) ──
  fu_title: "Agendar seguimento",
  fu_date: "Data",
  fu_time: "Hora",
  fu_note: "Nota (opcional)",
  fu_note_ph: "ex. confirmar detalhes da visita…",
  fu_confirm: "Agendar seguimento",
  fu_scheduling: "A agendar…",
  fu_success_prefix: "Seguimento agendado para", // "… {data}"
  fu_error: "Não foi possível agendar. Tenta de novo.",
  fu_upcoming_title: "Próximos seguimentos",
  // ── Cadência de seguimento (derivada) ──
  fu_today_panel_title: "Hoje",              // título do painel único "Today"
  fu_due_today_title: "Para hoje",
  fu_empty: "Nenhum seguimento para hoje.",
  fu_today: "hoje",
  fu_overdue_suffix: "em atraso",            // "{n}d em atraso"
  fu_classify: "classificar",
  fu_none: "Sem contacto",
  fu_every: "a cada",                        // "{classe} · a cada {n} dias"
  fu_days: "dias",
  fu_from_action: "de ação agendada",
  fu_classify_within: "classificar em 48h",
  fu_show_all: "Ver todos",                  // "Ver todos ({n})"
  fu_show_less: "Ver menos",
  // No-answer one-click log + attempts + auto-downgrade
  na_no_answer: "📞 Sem resposta",
  na_no_answer_email: "✉️ Sem resposta",
  fu_attempts_title: "rondas sem resposta",
  fu_undo: "Anular",
  fu_downgraded: "Movido para {to} após {n} rondas sem resposta",       // toast
  fu_downgrade_note: "Movido automaticamente para {to} após {n} rondas sem resposta", // stored note
  d_last_contacted: "Último contacto",
  d_next_followup: "Próximo seguimento",
  // Round-2 rules (brandon only; PT fallbacks for parity)
  fu_requalify: "requalificar",
  fu_next_email: "Próximo email",
  fu_email_due: "email em atraso",
  d_send_breakup: "👋 Enviar despedida por WhatsApp",
  d_needs_regrade: "🔁 Requalificar",
  d_needs_regrade_flagged: "🔁 Marcado para requalificar — na lista de seguimento",
  d_lost_reason: "Motivo da perda",
  lost_reason_title: "Porque é que este lead foi perdido?",
  lost_reason_hint: "Escolhe um motivo para analisar o padrão mais tarde.",
  lost_reason_confirm: "Marcar como Perdido",
  lost_reason_cancel: "Cancelar",
  csv_col_lost_reason: "Motivo da perda",

  // ── Calendar (CalendarView / EventModal / DateTimePicker) ──
  cal_prev: "Anterior",
  cal_next: "Seguinte",
  cal_updating: "a atualizar…",
  cal_month: "Mês",
  cal_week: "Semana",
  cal_new_event: "+ Novo evento",
  cal_new_event_short: "+ Evento",
  cal_loading: "A carregar calendário…",
  cal_not_connected: "Não foi possível carregar o calendário.",
  cal_showing_cached: "A mostrar os dados anteriores.",
  cal_partial: "Alguns calendários não estão ligados:", // "… {ids}"
  cal_readonly: "Só leitura (calendário secundário)",
  cal_untitled: "Sem título",       // primary calendar, no summary
  cal_untitled_busy: "Ocupado",     // secondary (read-only) calendar, no summary
  cal_legend_primary: "Pessoal",    // legend dot (only shown with a secondary calendar)
  cal_legend_secondary: "Trabalho",
  cal_more: "mais",                  // "+{n} mais"
  cal_no_events: "Sem eventos neste dia.",
  cal_all_day: "Dia inteiro",
  cal_all_day_suffix: "dia inteiro", // "… · dia inteiro"
  cal_hour: "Hora",
  cal_min: "Min",
  weekdays_short: ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"], // Monday-first
  cal_new_title: "Novo evento",
  cal_edit_title: "Editar evento",
  cal_view_title: "Evento",
  cal_edit: "Editar",
  cal_delete: "Eliminar",
  cal_f_title: "Título",
  cal_title_ph: "Ex. Visita com João",
  cal_date: "Data",
  cal_start: "Início",
  cal_duration: "Duração",
  cal_reminder: "Notificação",
  cal_location: "Localização",
  cal_location_ph: "Ex. Escritório, Aljezur",
  cal_description: "Descrição",
  cal_optional: "(opcional)",
  cal_title_required: "O título é obrigatório.",
  cal_delete_confirm: "Eliminar este evento do calendário?",
  cal_delete_failed: "Não foi possível eliminar.",
  cal_ends_at_prefix: "termina às",  // "termina às 14:30"
  cal_ends_on_prefix: "termina",     // "termina 5 ago, 14:30"
  cal_rem_none: "Sem notificação",
  cal_rem_hour: "1 hora",
  cal_rem_day: "1 dia antes",
  cal_rem_hours_suffix: "horas antes",
  cal_rem_days_suffix: "dias antes",

  // ── Duplicate detection + merge (dedupe feature) ──
  dup_badge: "Possível duplicado",           // row indicator tooltip
  dup_title: "Possível duplicado",           // drawer panel title
  dup_of: "Igual a:",                        // "Igual a: {nome} · {origem} · {data}"
  dup_matched_phone: "mesmo telefone",
  dup_matched_email: "mesmo email",
  dup_primary_hint: "O registo principal mantém o estado, a classificação e as notas. Nada é apagado — podes separar a qualquer momento.",
  dup_primary_label: "Principal:",           // "Principal: {nome}"
  dup_switch_primary: "Trocar",              // switch which record is primary
  dup_merge: "Unir",
  dup_merging: "A unir…",
  dup_merge_failed: "Não foi possível unir. Tenta de novo.",
  merged_badge: "Unido",                     // row indicator tooltip (+ count)
  merged_title: "Registos unidos",
  merged_sources: "Origens",                 // chips heading
  merged_answers: "Respostas do formulário", // grouped summaries heading
  dup_from: "De",                            // origin hint: "De {origem}" on a borrowed field
  merged_notes_title: "Histórico de notas",
  merged_note_primary: "principal",          // origin tag on a note from the primary
  merged_unmerge: "Separar",
  merged_unmerging: "A separar…",
  merged_unmerge_confirm: "Separar este registo? Volta a aparecer como lead independente.",
  merged_unmerge_failed: "Não foi possível separar.",

  // ── WhatsApp templates manager (templates feature) ──
  tpl_title: "Mensagens WhatsApp",
  tpl_subtitle: "Os textos que o notificador de leads envia por campanha. Um é escolhido ao acaso (anti-spam).",
  tpl_loading: "A carregar mensagens…",
  tpl_load_failed: "Não foi possível carregar as mensagens.",
  tpl_empty: "Ainda não há mensagens.",
  tpl_audience_specific_area: "Área específica",
  tpl_audience_open: "Aberto a todas",
  tpl_default_group: "Padrão (fallback)",
  tpl_default_hint: "Usado quando nenhuma campanha corresponde.",
  tpl_active: "Ativa",
  tpl_inactive: "Inativa",
  tpl_save: "Guardar",
  tpl_saving: "A guardar…",
  tpl_saved: "Guardado ✓",
  tpl_save_failed: "Não foi possível guardar.",
  tpl_delete: "Eliminar",
  tpl_delete_confirm: "Eliminar esta mensagem?",
  tpl_delete_failed: "Não foi possível eliminar.",
  tpl_sort: "Ordem",
  tpl_body_label: "Texto da mensagem",
  tpl_add_variant: "+ Adicionar variante",
  tpl_add_group: "+ Adicionar campanha",
  tpl_new_group_key_ph: "ex. vale formoso",
  tpl_new_group_help: "Tem de aparecer no nome da campanha (sem distinção de maiúsculas), ex. vale formoso",
  tpl_new_group_create: "Criar grupo",
  tpl_new_group_cancel: "Cancelar",
  tpl_empty_body: "O texto não pode ficar vazio.",
  tpl_warn_area: "Este texto de “área específica” não tem o marcador {area}.",
  tpl_placeholders_title: "Marcadores",
  tpl_ph_greeting: "{greeting} → rotativo a partir da tua lista de saudações (editável aqui)",
  tpl_greetings_title: "Saudações",
  tpl_greetings_hint: "Escolhidas ao acaso para o {greeting}.",
  tpl_greeting_add_ph: "Adicionar saudação…",
  tpl_greeting_add: "Adicionar",
  tpl_greeting_min: "Mantém pelo menos uma saudação.",
  tpl_greeting_edit: "Editar",
  tpl_greeting_cancel: "Cancelar",
  tpl_ph_name: "{name} → primeiro nome do lead",
  tpl_ph_area: "{area} → área do formulário (buyers reel)",
  tpl_ph_campaign: "{campaign} → nome curto da campanha",
  tpl_preview: "Pré-visualização",
  tpl_matches: "Corresponde a uma campanha ativa",
  tpl_no_match: "Nenhuma campanha ativa corresponde a esta chave",
  tpl_unmatched_title: "Campanhas a usar as mensagens padrão",
  tpl_unmatched_hint: "Estas campanhas ativas não correspondem a nenhum grupo acima.",
  tpl_create_group_for: "Criar grupo",
  tpl_sample_greeting: "Olá",
  tpl_sample_name: "João",
  tpl_sample_area: "Quinta do Lago",

  // ── Dates ──
  date_locale: "pt-PT",
  today: "Hoje",
  yesterday: "Ontem",
  days_ago_suffix: "atrás",               // "{n}d atrás"
  months_short: ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"],
};

export function t(key) {
  const v = config.labels && config.labels[key];
  return v != null ? v : DEFAULTS[key];
}
