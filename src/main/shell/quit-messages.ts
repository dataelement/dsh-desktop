import { desktopLocale, type DesktopLocale } from '../../shared/desktop-locale'

export interface QuitMessages {
  title: string
  quit: string
  cancel: string
  active: string
  scheduled: string
  both: string
  unknown: string
}

const messages: Record<DesktopLocale, QuitMessages> = {
  en: { title: 'Quit the app?', quit: 'Quit', cancel: 'Cancel', active: 'Running or queued tasks will stop.', scheduled: 'Scheduled tasks will not run while the app is closed.', both: 'Running or queued tasks will stop. Scheduled tasks will not run while the app is closed.', unknown: 'Task status could not be checked. Quitting may interrupt running or scheduled tasks.' },
  zh: { title: '退出应用？', quit: '退出', cancel: '取消', active: '正在运行或排队的任务将停止。', scheduled: '应用退出后，定时任务将无法执行。', both: '正在运行或排队的任务将停止。应用退出后，定时任务将无法执行。', unknown: '无法确认任务状态。退出可能中断正在运行或定时执行的任务。' },
  ja: { title: 'アプリを終了しますか？', quit: '終了', cancel: 'キャンセル', active: '実行中または待機中のタスクが停止します。', scheduled: 'アプリの終了中は予約タスクが実行されません。', both: '実行中または待機中のタスクが停止します。アプリの終了中は予約タスクが実行されません。', unknown: 'タスクの状態を確認できませんでした。終了すると実行中または予約済みのタスクが中断される可能性があります。' },
  es: { title: '¿Salir de la aplicación?', quit: 'Salir', cancel: 'Cancelar', active: 'Las tareas en curso o en cola se detendrán.', scheduled: 'Las tareas programadas no se ejecutarán con la aplicación cerrada.', both: 'Las tareas en curso o en cola se detendrán. Las tareas programadas no se ejecutarán con la aplicación cerrada.', unknown: 'No se pudo comprobar el estado. Salir puede interrumpir tareas en curso o programadas.' },
  fr: { title: 'Quitter l’application ?', quit: 'Quitter', cancel: 'Annuler', active: 'Les tâches en cours ou en attente seront arrêtées.', scheduled: 'Les tâches planifiées ne seront pas exécutées lorsque l’application est fermée.', both: 'Les tâches en cours ou en attente seront arrêtées. Les tâches planifiées ne seront pas exécutées lorsque l’application est fermée.', unknown: 'Impossible de vérifier les tâches. Quitter peut interrompre des tâches en cours ou planifiées.' },
  de: { title: 'App beenden?', quit: 'Beenden', cancel: 'Abbrechen', active: 'Laufende oder wartende Aufgaben werden gestoppt.', scheduled: 'Geplante Aufgaben werden bei geschlossener App nicht ausgeführt.', both: 'Laufende oder wartende Aufgaben werden gestoppt. Geplante Aufgaben werden bei geschlossener App nicht ausgeführt.', unknown: 'Der Aufgabenstatus konnte nicht geprüft werden. Das Beenden kann laufende oder geplante Aufgaben unterbrechen.' },
  ru: { title: 'Выйти из приложения?', quit: 'Выйти', cancel: 'Отмена', active: 'Текущие задачи и задачи в очереди будут остановлены.', scheduled: 'Запланированные задачи не выполняются при закрытом приложении.', both: 'Текущие задачи и задачи в очереди будут остановлены. Запланированные задачи не выполняются при закрытом приложении.', unknown: 'Не удалось проверить состояние задач. Выход может прервать текущие или запланированные задачи.' },
  pt: { title: 'Sair do aplicativo?', quit: 'Sair', cancel: 'Cancelar', active: 'As tarefas em execução ou na fila serão interrompidas.', scheduled: 'As tarefas agendadas não serão executadas com o aplicativo fechado.', both: 'As tarefas em execução ou na fila serão interrompidas. As tarefas agendadas não serão executadas com o aplicativo fechado.', unknown: 'Não foi possível verificar as tarefas. Sair pode interromper tarefas em execução ou agendadas.' }
}

/** Resolve copy at presentation time without changing the saved preference. */
export function quitMessages(locale: string): QuitMessages {
  return messages[desktopLocale(locale) ?? 'en']
}
