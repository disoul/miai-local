// The words this app adds to the viewer's, in the viewer's four languages.

export interface LocalStrings {
  pace: string;
  paceNormal: string;
  paceFast: string;
  paceInstant: string;
  paceHint: string;
  data: string;
  games: string;
  reviews: string;
  tables: string;
  exportLibrary: string;
  importGames: string;
  clearReviews: string;
  imported: (added: number, duplicates: number, failed: number) => string;
  engine: string;
  engineWorkers: string;
  engineModel: string;
  resumeTitle: string;
  resumeOpponent: (name: string) => string;
  resumeHands: (played: number) => string;
  resumeContinue: string;
  resumeAbandon: string;
  resumeAbandonSure: string;
  resumeLater: string;
  resumePill: string;
  favorites: string;
  favoritesKeep: string;
  favoritesKept: string;
  favoritesSaveTitle: string;
  favoritesFolder: string;
  favoritesNewFolder: string;
  favoritesFolderName: string;
  favoritesFirstFolder: string;
  favoritesName: string;
  favoritesSave: string;
  favoritesCancel: string;
  favoritesDone: string;
  favoritesEmpty: string;
  favoritesEmptyFolder: string;
  favoritesRename: string;
  favoritesMove: string;
  favoritesRemove: string;
  favoritesRemoveSure: string;
  favoritesRemoveFolder: string;
  favoritesRemoveFolderSure: (positions: number) => string;
  favoritesQuestion: string;
  favoritesAnswer: string;
  favoritesBefore: string;
  favoritesAfter: string;
  favoritesBack: string;
  offline: string;
  offlineReady: string;
  offlinePartial: string;
  offlineUnsupported: string;
  offlinePackaged: string;
  preflight: string;
  preflightHint: string;
  preflightRun: string;
  preflightRunning: string;
  preflightReady: string;
  preflightNotReady: string;
  checkWindow: string;
  checkWindowPass: string;
  checkWindowFail: string;
  checkFiles: string;
  checkFilesValue: (kept: number, total: number) => string;
  checkFilesNone: string;
  checkEngine: string;
  checkEngineValue: (ms: number) => string;
  checkStorage: string;
  checkStorageValue: (games: number) => string;
  checkPersistence: string;
  checkPersistencePass: (megabytes: number) => string;
  checkPersistenceWarn: string;
  checkFailed: string;
  unofficial: string;
  officialSite: string;
  about: string;
  aboutText: string;
  interfaceBy: string;
  modelLicense: string;
  sourceNotes: string;
  version: string;
  logTitle: string;
  logMissing: string;
  logDownload: string;
  logCopy: string;
  logCopied: string;
  logReview: string;
  logDelete: string;
  logDeleteConfirm: string;
  logRounds: string;
  logRoundsHint: string;
  logPlace: (place: number) => string;
  logSaved: string;
  backHome: string;
}

const en: LocalStrings = {
  pace: 'Table speed',
  paceNormal: 'Standard',
  paceFast: 'Fast',
  paceInstant: 'No pauses',
  paceHint: 'How long the table pauses between moves. A new table uses the speed chosen here.',
  data: 'Data in this browser',
  games: 'Games in the library',
  reviews: 'Saved reviews',
  tables: 'Open tables',
  exportLibrary: 'Export library',
  importGames: 'Import games',
  clearReviews: 'Clear reviews',
  imported: (added, duplicates, failed) => `${added} added, ${duplicates} already kept, ${failed} unreadable`,
  engine: 'Engine',
  engineWorkers: 'Parallel workers',
  engineModel: 'Model release',
  resumeTitle: 'Your last game is unfinished',
  resumeOpponent: name => `against ${name}`,
  resumeHands: played => (played === 0 ? 'in its first hand' : played === 1 ? '1 hand played' : `${played} hands played`),
  resumeContinue: 'Continue the game',
  resumeAbandon: 'Give this game up',
  resumeAbandonSure: 'Tap again to give it up (no record is kept)',
  resumeLater: 'Not now',
  resumePill: 'Continue last game',
  favorites: 'Saved positions',
  favoritesKeep: '☆ Save position',
  favoritesKept: '★ Saved',
  favoritesSaveTitle: 'Save this position',
  favoritesFolder: 'Folder',
  favoritesNewFolder: '+ New folder',
  favoritesFolderName: 'Name of the new folder',
  favoritesFirstFolder: 'Favorites',
  favoritesName: 'Name of the position',
  favoritesSave: 'Save',
  favoritesCancel: 'Cancel',
  favoritesDone: 'Done',
  favoritesEmpty: 'No position saved yet. In a review, go to a frame and choose "Save position".',
  favoritesEmptyFolder: 'This folder is empty.',
  favoritesRename: 'Rename',
  favoritesMove: 'Move to…',
  favoritesRemove: 'Remove',
  favoritesRemoveSure: 'Tap again to remove',
  favoritesRemoveFolder: 'Remove folder',
  favoritesRemoveFolderSure: positions => `Tap again to remove it${positions ? ` and its ${positions} position${positions === 1 ? '' : 's'}` : ''}`,
  favoritesQuestion: 'What would you play here?',
  favoritesAnswer: 'Show the answer',
  favoritesBefore: 'Previous',
  favoritesAfter: 'Next',
  favoritesBack: 'Back to saved positions',
  offline: 'Offline use',
  offlineReady: 'Everything is saved in this browser',
  offlinePartial: 'Still saving, or not complete yet',
  offlineUnsupported: 'Needs https or localhost',
  offlinePackaged: 'Desktop app: everything is on this computer',
  preflight: 'Check before going offline',
  preflightHint: 'Loads both models and makes a move with each, counts the saved files and writes to storage. Run it with the network on, then again in airplane mode.',
  preflightRun: 'Run the check',
  preflightRunning: 'Checking…',
  preflightReady: 'Everything is on this device: the app is ready to use with no network.',
  preflightNotReady: 'Not ready for offline use yet. See the rows marked ✗.',
  checkWindow: 'Opened from the Home Screen',
  checkWindowPass: 'Yes',
  checkWindowFail: 'No: add the page to the Home Screen and run the check there',
  checkFiles: 'App files saved',
  checkFilesValue: (kept, total) => `${kept} / ${total}`,
  checkFilesNone: 'No offline copy (needs https or localhost)',
  checkEngine: 'Models load and play',
  checkEngineValue: ms => `OK · first move in ${ms} ms`,
  checkStorage: 'Library storage',
  checkStorageValue: games => `OK · ${games} games`,
  checkPersistence: 'Storage kept by the browser',
  checkPersistencePass: megabytes => `Persistent · ${megabytes} MB`,
  checkPersistenceWarn: 'Not promised: the browser may clear it if space runs short',
  checkFailed: 'Failed',
  unofficial: 'An unofficial offline build of Miai Mahjong',
  officialSite: 'Official site',
  about: 'About',
  aboutText: 'Every game, AI move and review is computed in this browser. Nothing is sent anywhere.',
  interfaceBy: 'Interface and AI',
  modelLicense: 'Licenses',
  sourceNotes: 'Engines',
  version: 'Version',
  logTitle: 'Game log',
  logMissing: 'This game is not in the library.',
  logDownload: 'Download',
  logCopy: 'Copy JSON',
  logCopied: 'Copied',
  logReview: 'Review',
  logDelete: 'Delete',
  logDeleteConfirm: 'Delete this game and its reviews from the library?',
  logRounds: 'Rounds',
  logRoundsHint: 'Each link opens the round in the tenhou.net/6 viewer, which needs a network connection.',
  logPlace: place => `Place ${place}`,
  logSaved: 'Saved',
  backHome: 'Home',
};

const zhHans: LocalStrings = {
  pace: '对局速度',
  paceNormal: '标准',
  paceFast: '快速',
  paceInstant: '无停顿',
  paceHint: '牌桌在每一步之间停顿的时间。新开的对局使用这里选择的速度。',
  data: '本浏览器中的数据',
  games: '牌谱库中的对局',
  reviews: '已保存的分析',
  tables: '进行中的对局',
  exportLibrary: '导出牌谱库',
  importGames: '导入牌谱',
  clearReviews: '清除分析',
  imported: (added, duplicates, failed) => `新增 ${added} 局，已有 ${duplicates} 局，无法读取 ${failed} 个`,
  engine: '引擎',
  engineWorkers: '并行线程数',
  engineModel: '模型版本',
  resumeTitle: '上次的对局还没打完',
  resumeOpponent: name => `对手 ${name}`,
  resumeHands: played => (played === 0 ? '第一局进行中' : `已打完 ${played} 局`),
  resumeContinue: '继续对局',
  resumeAbandon: '放弃这一局',
  resumeAbandonSure: '再点一次确认放弃（不会留下牌谱）',
  resumeLater: '稍后再说',
  resumePill: '继续上次对局',
  favorites: '收藏夹',
  favoritesKeep: '☆ 收藏局面',
  favoritesKept: '★ 已收藏',
  favoritesSaveTitle: '收藏这个局面',
  favoritesFolder: '收藏夹',
  favoritesNewFolder: '＋ 新建收藏夹',
  favoritesFolderName: '新收藏夹的名称',
  favoritesFirstFolder: '默认收藏夹',
  favoritesName: '局面名称',
  favoritesSave: '保存',
  favoritesCancel: '取消',
  favoritesDone: '完成',
  favoritesEmpty: '还没有收藏的局面。在复盘里停到想留的那一步，点右上角的「收藏局面」。',
  favoritesEmptyFolder: '这个收藏夹是空的。',
  favoritesRename: '改名',
  favoritesMove: '移动到…',
  favoritesRemove: '删除',
  favoritesRemoveSure: '再点一次确认删除',
  favoritesRemoveFolder: '删除收藏夹',
  favoritesRemoveFolderSure: positions => (positions ? `再点一次确认删除（连同其中 ${positions} 个局面）` : '再点一次确认删除'),
  favoritesQuestion: '这里你会怎么打？',
  favoritesAnswer: '显示答案',
  favoritesBefore: '上一个',
  favoritesAfter: '下一个',
  favoritesBack: '返回收藏夹',
  offline: '离线使用',
  offlineReady: '全部内容已保存在本浏览器中',
  offlinePartial: '仍在保存，或尚未完成',
  offlineUnsupported: '需要通过 https 或 localhost 访问',
  offlinePackaged: '桌面版：全部内容都在本机，不需要网络',
  preflight: '离线自检',
  preflightHint: '实际加载两个模型并各走一手，清点已保存的文件，并读写一次存储。先联网跑一遍，再开飞行模式跑一遍。',
  preflightRun: '开始自检',
  preflightRunning: '正在检查…',
  preflightReady: '全部内容都在本机：可以放心断网使用。',
  preflightNotReady: '还不能离线使用，请看标 ✗ 的项目。',
  checkWindow: '从主屏幕图标打开',
  checkWindowPass: '是',
  checkWindowFail: '否：请先「添加到主屏幕」，再从图标打开后自检',
  checkFiles: '应用文件已保存',
  checkFilesValue: (kept, total) => `${kept} / ${total}`,
  checkFilesNone: '没有离线副本（需要 https 或 localhost）',
  checkEngine: '模型可加载并出牌',
  checkEngineValue: ms => `正常 · 首手 ${ms} 毫秒`,
  checkStorage: '牌谱库存储',
  checkStorageValue: games => `正常 · ${games} 局`,
  checkPersistence: '浏览器保留存储',
  checkPersistencePass: megabytes => `已持久化 · ${megabytes} MB`,
  checkPersistenceWarn: '未获保证：空间紧张时浏览器可能清除',
  checkFailed: '失败',
  unofficial: 'Miai Mahjong 的非官方离线版',
  officialSite: '官方站点',
  about: '关于',
  aboutText: '所有对局、AI 出牌与分析都在本浏览器内计算，不会向任何地方发送数据。',
  interfaceBy: '界面与 AI',
  modelLicense: '许可与致谢',
  sourceNotes: '引擎',
  version: '版本',
  logTitle: '牌谱',
  logMissing: '牌谱库中没有这局对局。',
  logDownload: '下载',
  logCopy: '复制 JSON',
  logCopied: '已复制',
  logReview: '分析',
  logDelete: '删除',
  logDeleteConfirm: '从牌谱库中删除这局对局及其分析？',
  logRounds: '各局',
  logRoundsHint: '每个链接会在 tenhou.net/6 牌谱查看器中打开该局，需要联网。',
  logPlace: place => `第 ${place} 位`,
  logSaved: '保存于',
  backHome: '首页',
};

const zhHant: LocalStrings = {
  pace: '對局速度',
  paceNormal: '標準',
  paceFast: '快速',
  paceInstant: '無停頓',
  paceHint: '牌桌在每一步之間停頓的時間。新開的對局使用這裡選擇的速度。',
  data: '本瀏覽器中的資料',
  games: '牌譜庫中的對局',
  reviews: '已儲存的分析',
  tables: '進行中的對局',
  exportLibrary: '匯出牌譜庫',
  importGames: '匯入牌譜',
  clearReviews: '清除分析',
  imported: (added, duplicates, failed) => `新增 ${added} 局，已有 ${duplicates} 局，無法讀取 ${failed} 個`,
  engine: '引擎',
  engineWorkers: '並行執行緒數',
  engineModel: '模型版本',
  resumeTitle: '上次的對局還沒打完',
  resumeOpponent: name => `對手 ${name}`,
  resumeHands: played => (played === 0 ? '第一局進行中' : `已打完 ${played} 局`),
  resumeContinue: '繼續對局',
  resumeAbandon: '放棄這一局',
  resumeAbandonSure: '再點一次確認放棄（不會留下牌譜）',
  resumeLater: '稍後再說',
  resumePill: '繼續上次對局',
  favorites: '收藏夾',
  favoritesKeep: '☆ 收藏局面',
  favoritesKept: '★ 已收藏',
  favoritesSaveTitle: '收藏這個局面',
  favoritesFolder: '收藏夾',
  favoritesNewFolder: '＋ 新增收藏夾',
  favoritesFolderName: '新收藏夾的名稱',
  favoritesFirstFolder: '預設收藏夾',
  favoritesName: '局面名稱',
  favoritesSave: '儲存',
  favoritesCancel: '取消',
  favoritesDone: '完成',
  favoritesEmpty: '還沒有收藏的局面。在覆盤裡停到想留的那一步，點右上角的「收藏局面」。',
  favoritesEmptyFolder: '這個收藏夾是空的。',
  favoritesRename: '改名',
  favoritesMove: '移動到…',
  favoritesRemove: '刪除',
  favoritesRemoveSure: '再點一次確認刪除',
  favoritesRemoveFolder: '刪除收藏夾',
  favoritesRemoveFolderSure: positions => (positions ? `再點一次確認刪除（連同其中 ${positions} 個局面）` : '再點一次確認刪除'),
  favoritesQuestion: '這裡你會怎麼打？',
  favoritesAnswer: '顯示答案',
  favoritesBefore: '上一個',
  favoritesAfter: '下一個',
  favoritesBack: '返回收藏夾',
  offline: '離線使用',
  offlineReady: '全部內容已儲存在本瀏覽器中',
  offlinePartial: '仍在儲存，或尚未完成',
  offlineUnsupported: '需要透過 https 或 localhost 存取',
  offlinePackaged: '桌面版：全部內容都在本機，不需要網路',
  preflight: '離線自檢',
  preflightHint: '實際載入兩個模型並各走一手，清點已儲存的檔案，並讀寫一次儲存空間。先連線跑一遍，再開飛航模式跑一遍。',
  preflightRun: '開始自檢',
  preflightRunning: '正在檢查…',
  preflightReady: '全部內容都在本機：可以放心斷網使用。',
  preflightNotReady: '還不能離線使用，請看標 ✗ 的項目。',
  checkWindow: '從主畫面圖示開啟',
  checkWindowPass: '是',
  checkWindowFail: '否：請先「加入主畫面」，再從圖示開啟後自檢',
  checkFiles: '應用檔案已儲存',
  checkFilesValue: (kept, total) => `${kept} / ${total}`,
  checkFilesNone: '沒有離線副本（需要 https 或 localhost）',
  checkEngine: '模型可載入並出牌',
  checkEngineValue: ms => `正常 · 首手 ${ms} 毫秒`,
  checkStorage: '牌譜庫儲存',
  checkStorageValue: games => `正常 · ${games} 局`,
  checkPersistence: '瀏覽器保留儲存',
  checkPersistencePass: megabytes => `已持久化 · ${megabytes} MB`,
  checkPersistenceWarn: '未獲保證：空間不足時瀏覽器可能清除',
  checkFailed: '失敗',
  unofficial: 'Miai Mahjong 的非官方離線版',
  officialSite: '官方網站',
  about: '關於',
  aboutText: '所有對局、AI 出牌與分析都在本瀏覽器內計算，不會向任何地方傳送資料。',
  interfaceBy: '介面與 AI',
  modelLicense: '授權與致謝',
  sourceNotes: '引擎',
  version: '版本',
  logTitle: '牌譜',
  logMissing: '牌譜庫中沒有這局對局。',
  logDownload: '下載',
  logCopy: '複製 JSON',
  logCopied: '已複製',
  logReview: '分析',
  logDelete: '刪除',
  logDeleteConfirm: '從牌譜庫中刪除這局對局及其分析？',
  logRounds: '各局',
  logRoundsHint: '每個連結會在 tenhou.net/6 牌譜檢視器中開啟該局，需要連線。',
  logPlace: place => `第 ${place} 位`,
  logSaved: '儲存於',
  backHome: '首頁',
};

const ja: LocalStrings = {
  pace: '対局の速さ',
  paceNormal: '標準',
  paceFast: '速い',
  paceInstant: '待ち時間なし',
  paceHint: '卓が一手ごとに待つ時間です。新しい対局からここで選んだ速さになります。',
  data: 'このブラウザ内のデータ',
  games: '牌譜ライブラリの対局',
  reviews: '保存済みの解析',
  tables: '進行中の対局',
  exportLibrary: 'ライブラリを書き出す',
  importGames: '牌譜を読み込む',
  clearReviews: '解析を消去',
  imported: (added, duplicates, failed) => `${added} 局を追加、${duplicates} 局は保存済み、${failed} 個は読めませんでした`,
  engine: 'エンジン',
  engineWorkers: '並列ワーカー数',
  engineModel: 'モデルのリリース',
  resumeTitle: '前回の対局が途中です',
  resumeOpponent: name => `相手 ${name}`,
  resumeHands: played => (played === 0 ? '1局目の途中' : `${played}局終了`),
  resumeContinue: '対局を続ける',
  resumeAbandon: 'この対局をやめる',
  resumeAbandonSure: 'もう一度押すと破棄します（牌譜は残りません）',
  resumeLater: 'あとで',
  resumePill: '前回の対局を続ける',
  favorites: '保存した局面',
  favoritesKeep: '☆ 局面を保存',
  favoritesKept: '★ 保存済み',
  favoritesSaveTitle: 'この局面を保存',
  favoritesFolder: 'フォルダ',
  favoritesNewFolder: '＋ 新しいフォルダ',
  favoritesFolderName: '新しいフォルダの名前',
  favoritesFirstFolder: 'お気に入り',
  favoritesName: '局面の名前',
  favoritesSave: '保存',
  favoritesCancel: 'キャンセル',
  favoritesDone: '完了',
  favoritesEmpty: '保存した局面はまだありません。検討で残したい場面まで進み、右上の「局面を保存」を押してください。',
  favoritesEmptyFolder: 'このフォルダは空です。',
  favoritesRename: '名前を変更',
  favoritesMove: '移動…',
  favoritesRemove: '削除',
  favoritesRemoveSure: 'もう一度押すと削除します',
  favoritesRemoveFolder: 'フォルダを削除',
  favoritesRemoveFolderSure: positions => (positions ? `もう一度押すと削除します（中の ${positions} 局面も）` : 'もう一度押すと削除します'),
  favoritesQuestion: 'ここで何を切りますか？',
  favoritesAnswer: '答えを見る',
  favoritesBefore: '前へ',
  favoritesAfter: '次へ',
  favoritesBack: '保存した局面に戻る',
  offline: 'オフライン利用',
  offlineReady: 'すべてこのブラウザに保存されています',
  offlinePartial: '保存中、またはまだ完了していません',
  offlineUnsupported: 'https か localhost が必要です',
  offlinePackaged: 'デスクトップ版：すべてこのコンピューター内にあり、ネットワークは不要です',
  preflight: 'オフライン前の確認',
  preflightHint: '二つのモデルを実際に読み込んで一手ずつ打ち、保存済みファイルを数え、ストレージに書き込みます。オンラインで一度、機内モードでもう一度実行してください。',
  preflightRun: '確認を実行',
  preflightRunning: '確認中…',
  preflightReady: 'すべてこの端末にあります。ネットワークなしで使えます。',
  preflightNotReady: 'まだオフラインでは使えません。✗ の項目を確認してください。',
  checkWindow: 'ホーム画面から起動',
  checkWindowPass: 'はい',
  checkWindowFail: 'いいえ：「ホーム画面に追加」してから、そのアイコンで開いて確認してください',
  checkFiles: 'アプリのファイル',
  checkFilesValue: (kept, total) => `${kept} / ${total}`,
  checkFilesNone: 'オフライン用のコピーがありません（https か localhost が必要）',
  checkEngine: 'モデルの読み込みと打牌',
  checkEngineValue: ms => `正常 · 最初の一手 ${ms} ミリ秒`,
  checkStorage: '牌譜ライブラリの保存',
  checkStorageValue: games => `正常 · ${games} 局`,
  checkPersistence: 'ブラウザによる保持',
  checkPersistencePass: megabytes => `永続化済み · ${megabytes} MB`,
  checkPersistenceWarn: '保証なし：空き容量が少ないと消去される場合があります',
  checkFailed: '失敗',
  unofficial: 'Miai Mahjong の非公式オフライン版',
  officialSite: '公式サイト',
  about: 'このアプリについて',
  aboutText: '対局、AI の打牌、解析はすべてこのブラウザ内で計算され、どこにも送信されません。',
  interfaceBy: '画面と AI',
  modelLicense: 'ライセンスと謝辞',
  sourceNotes: 'エンジン',
  version: 'バージョン',
  logTitle: '牌譜',
  logMissing: 'この対局はライブラリにありません。',
  logDownload: 'ダウンロード',
  logCopy: 'JSON をコピー',
  logCopied: 'コピーしました',
  logReview: '解析',
  logDelete: '削除',
  logDeleteConfirm: 'この対局とその解析をライブラリから削除しますか？',
  logRounds: '各局',
  logRoundsHint: '各リンクは tenhou.net/6 ビューアでその局を開きます。ネットワーク接続が必要です。',
  logPlace: place => `${place} 位`,
  logSaved: '保存日時',
  backHome: 'ホーム',
};

export const localStrings = { en, 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja } as const;
