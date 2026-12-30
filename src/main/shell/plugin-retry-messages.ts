import { desktopLocale, type DesktopLocale } from '../../shared/desktop-locale'

const messages = {
  zh: (name: string) => ({
    question: `要重新加载 ${name} 吗？`, risk: '确认后将不再跳过此插件。如果问题尚未修复，插件可能再次启动超时或失败。',
    retry: '确认重试', cancel: '取消', saved: `已取消跳过 ${name}`,
    when: '要现在重启以重新加载该插件，还是下次启动时再生效？', busy: '立即重启会中断正在运行或定时的任务。',
    restart: '立即重启', later: '下次启动时生效', close: '关闭',
    failed: `无法取消跳过 ${name}`, failureDetail: '跳过记录没有写成功，下次启动仍会跳过该插件。'
  }),
  en: (name: string) => ({
    question: `Try loading ${name} again?`, risk: 'This plugin will no longer be skipped. If the issue persists, it may time out or fail to start again.',
    retry: 'Retry', cancel: 'Cancel', saved: `Retry is ready for ${name}`,
    when: 'Restart now to reload this plugin, or wait until the next launch?', busy: 'Restarting now will interrupt running or scheduled tasks.',
    restart: 'Restart now', later: 'Next launch', close: 'Close',
    failed: `Could not clear the skip for ${name}`, failureDetail: 'The skip record was not updated, so the next launch will still skip this plugin.'
  }),
  ja: (name: string) => ({
    question: `${name} の読み込みを再試行しますか？`, risk: 'このプラグインのスキップを解除します。問題が解決していない場合、再び起動がタイムアウトするか失敗する可能性があります。',
    retry: '再試行', cancel: 'キャンセル', saved: `${name} のスキップを解除しました`,
    when: '今すぐ再起動して読み込みますか？それとも次回の起動時に読み込みますか？', busy: '今すぐ再起動すると、実行中または予約済みのタスクが中断されます。',
    restart: '今すぐ再起動', later: '次回起動時', close: '閉じる',
    failed: `${name} のスキップを解除できません`, failureDetail: '変更を保存できなかったため、次回の起動時もこのプラグインをスキップします。'
  }),
  es: (name: string) => ({
    question: `¿Volver a cargar ${name}?`, risk: 'Se dejará de omitir este complemento. Si el problema persiste, el inicio podría volver a fallar o agotar el tiempo de espera.',
    retry: 'Reintentar', cancel: 'Cancelar', saved: `Ya no se omitirá ${name}`,
    when: '¿Reiniciar ahora para cargar el complemento o esperar al próximo inicio?', busy: 'Reiniciar ahora interrumpirá las tareas en curso o programadas.',
    restart: 'Reiniciar ahora', later: 'Al iniciar de nuevo', close: 'Cerrar',
    failed: `No se pudo dejar de omitir ${name}`, failureDetail: 'No se guardó el cambio. El complemento se seguirá omitiendo en el próximo inicio.'
  }),
  fr: (name: string) => ({
    question: `Réessayer de charger ${name} ?`, risk: 'Ce module ne sera plus ignoré. Si le problème persiste, le démarrage peut encore échouer ou dépasser le délai imparti.',
    retry: 'Réessayer', cancel: 'Annuler', saved: `${name} ne sera plus ignoré`,
    when: 'Redémarrer maintenant pour charger ce module ou attendre le prochain démarrage ?', busy: 'Un redémarrage immédiat interrompra les tâches en cours ou planifiées.',
    restart: 'Redémarrer maintenant', later: 'Au prochain démarrage', close: 'Fermer',
    failed: `Impossible de réactiver le chargement de ${name}`, failureDetail: 'La modification n’a pas été enregistrée. Le module sera encore ignoré au prochain démarrage.'
  }),
  de: (name: string) => ({
    question: `${name} erneut laden?`, risk: 'Das Plugin wird nicht mehr übersprungen. Besteht das Problem weiterhin, kann der Start erneut fehlschlagen oder das Zeitlimit überschreiten.',
    retry: 'Erneut versuchen', cancel: 'Abbrechen', saved: `${name} wird nicht mehr übersprungen`,
    when: 'Jetzt neu starten, um das Plugin zu laden, oder bis zum nächsten Start warten?', busy: 'Ein sofortiger Neustart unterbricht laufende oder geplante Aufgaben.',
    restart: 'Jetzt neu starten', later: 'Beim nächsten Start', close: 'Schließen',
    failed: `${name} wird weiterhin übersprungen`, failureDetail: 'Die Änderung konnte nicht gespeichert werden. Das Plugin wird beim nächsten Start erneut übersprungen.'
  }),
  ru: (name: string) => ({
    question: `Повторить загрузку ${name}?`, risk: 'Плагин больше не будет пропускаться. Если проблема не устранена, при запуске снова возможны ошибка или превышение времени ожидания.',
    retry: 'Повторить', cancel: 'Отмена', saved: `${name} больше не будет пропускаться`,
    when: 'Перезапустить сейчас для загрузки плагина или подождать до следующего запуска?', busy: 'Перезапуск прервёт текущие или запланированные задачи.',
    restart: 'Перезапустить сейчас', later: 'При следующем запуске', close: 'Закрыть',
    failed: `Не удалось отменить пропуск ${name}`, failureDetail: 'Изменение не сохранено. При следующем запуске плагин снова будет пропущен.'
  }),
  pt: (name: string) => ({
    question: `Tentar carregar ${name} novamente?`, risk: 'O plugin deixará de ser ignorado. Se o problema persistir, a inicialização poderá falhar ou exceder o tempo limite novamente.',
    retry: 'Tentar novamente', cancel: 'Cancelar', saved: `${name} deixará de ser ignorado`,
    when: 'Reiniciar agora para carregar o plugin ou aguardar a próxima inicialização?', busy: 'Reiniciar agora interromperá as tarefas em andamento ou agendadas.',
    restart: 'Reiniciar agora', later: 'Na próxima inicialização', close: 'Fechar',
    failed: `Não foi possível deixar de ignorar ${name}`, failureDetail: 'A alteração não foi salva. O plugin continuará sendo ignorado na próxima inicialização.'
  })
} satisfies Record<DesktopLocale, (name: string) => Record<string, string>>

export function pluginRetryMessages(locale: string, name: string) {
  return messages[desktopLocale(locale) ?? 'en'](name)
}
