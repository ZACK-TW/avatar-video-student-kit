/**
 * style-director.js
 * 自包含 AI 視覺導演決策庫（Style Director Catalog & Recommender）
 * 目的：讓 AI 在開發編程式影片時，不必猜測或套用單一模板，
 *       而是直接依據「內容題材、情緒、敘事任務、明暗偏好」自動選出最理想的
 *       自有引擎（lib/）、預設模式、轉場招式、幀率節奏與負面清單。
 */
(function (root) {
  'use strict';

  const CATALOG = [
    // ---- Track A-2D WebGL2（8 種，100% 無狀態任意 Seek）----
    {
      id: '2d:ink-wash', name: '水墨暈染', universe: '有機媒材', engine: 'StatelessArtEngine', preset: 'ink-wash',
      seekable: true, tone: 'light', fpsRhythm: '30fps 拍一',
      keywords: ['水墨', '文化', '東方', '歷史', '哲思', '人物', '詩意', '書法', '片頭', '留白', '傳統'],
      bestFor: '需要沉靜留白與東方紙墨氣質的片頭、人物專題、文化與哲學敘事',
      nativeTransition: '墨暈擴散吞沒（Ink Bloom）+ 液態文字折射揭示',
      avoid: '高密度多欄儀表板、霓虹科技感'
    },
    {
      id: '2d:indigo-wash', name: '靛青水彩', universe: '有機媒材', engine: 'StatelessArtEngine', preset: 'indigo-wash',
      seekable: true, tone: 'light', fpsRhythm: '30fps 拍一',
      keywords: ['水彩', '自然', '科普', '手記', '生態', '旅行', '溫暖', '插畫', '田野', '海洋'],
      bestFor: '自然生態、田野手記、溫暖科普、故事性說明短片',
      nativeTransition: '水霧洗白（Mist Wash）與棉紙邊緣暈染',
      avoid: '強烈警示或冷硬機械題材'
    },
    {
      id: '2d:risograph', name: '孔版印刷（Risograph）', universe: '印刷版畫', engine: 'StatelessArtEngine', preset: 'risograph',
      seekable: true, tone: 'light', fpsRhythm: '主體 12fps 拍二 / 運鏡 30fps',
      keywords: ['評論', '觀點', '新聞', '數據', '雜誌', '社會', '獨立', '設計', '海報', '印刷', '復古'],
      bestFor: '觀點評論、新聞調查、數據故事、獨立雜誌感專題',
      nativeTransition: '印版錯位節奏（Registration Kick）與滾筒掃描',
      avoid: '超過 3 種高飽和色疊印、柔焦漸層'
    },
    {
      id: '2d:double-exposure', name: '光學雙重曝光', universe: '光學膠片', engine: 'StatelessArtEngine', preset: 'double-exposure',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 拍一',
      keywords: ['電影', '情緒', '記憶', '品牌', '形象片', '音樂', '夢境', '轉折', '深度', '紀錄片'],
      bestFor: '情感高潮、人物內心獨白、品牌形象片頭與電影感轉場',
      nativeTransition: '色散焦外溶解 + 疊影流光',
      avoid: '密集表格與細小數據標註'
    },
    {
      id: '2d:liquid-metaball', name: '3D 液態金屬雕塑', universe: '光學膠片', engine: 'StatelessArtEngine', preset: 'liquid-metaball',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 拍一',
      keywords: ['未來', 'AI', '融合', '液態', '產品', '發表', '雕塑', '金屬', '前衛', '品牌'],
      bestFor: 'AI 產品發表、科技品牌識別、概念融合與前衛視覺片頭',
      nativeTransition: '液滴融合（SDF Smooth Union）',
      avoid: '傳統懷舊或紙本檔案題材'
    },
    {
      id: '2d:bayer-dither', name: '1-bit 秩序點陣', universe: '印刷版畫', engine: 'StatelessArtEngine', preset: 'bayer-dither',
      seekable: true, tone: 'light', fpsRhythm: '12fps 拍二',
      keywords: ['檔案', '歷史', '報紙', '傳真', '極簡', '黑白', '復古', '解密', '極客', '數位'],
      bestFor: '歷史檔案解密、極簡黑白觀點、復古電腦／傳真美學',
      nativeTransition: '點陣門檻掃描硬切',
      avoid: '華麗彩色漸層'
    },
    {
      id: '2d:thermal-xray', name: '熱成像／儀器實證', universe: '精密儀器', engine: 'StatelessArtEngine', preset: 'thermal-xray',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 拍一',
      keywords: ['熱成像', '調查', '能源', '硬體', '發熱', '晶片', '醫療', '偵測', '實證', '監測', '安全'],
      bestFor: '晶片散熱、能源分布、安全調查、科學與醫療實證解說',
      nativeTransition: '掃描線切換 + 色階量化',
      avoid: '溫馨抒情題材'
    },
    {
      id: '2d:caustic-glass', name: '水波焦散玻璃', universe: '光學膠片', engine: 'StatelessArtEngine', preset: 'caustic-glass',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 拍一',
      keywords: ['光學', '玻璃', '透明', '水波', '純淨', '科技', '美學', '質感', '折射', '靈感'],
      bestFor: '高端產品質感、光學／純淨概念、清透現代感片頭',
      nativeTransition: '焦散折射浮現',
      avoid: '粗糙雜訊過重的風格混用'
    },
    {
      id: '2d:streamline-press', name: '和紙流線版畫', universe: '印刷版畫', engine: 'StatelessArtEngine', preset: 'streamline-press',
      seekable: true, tone: 'light', fpsRhythm: '30fps 拍一',
      keywords: ['ZANDCLASS_01', '流線', '版畫', '和紙', '磁場', '氣流', '流體力學', '思想脈絡', '編輯插畫', '朱紅', '物理', '科普'],
      bestFor: 'ZANDCLASS_01 東方法式編輯插畫、科學力場／氣流／磁力線、思想脈絡流動敘事',
      nativeTransition: '勢流駐點繞行與紙纖雕刻揭示',
      avoid: '暗黑高飽和霓虹元素'
    },
    {
      id: '2d:engraved-patina', name: '隨機六角雕刻微紋理', universe: '有機媒材', engine: 'StatelessArtEngine', preset: 'engraved-patina',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 拍一',
      keywords: ['工藝', '青銅', '黃銅', '銅綠', '雕刻', '歷史', '文物', '器物', '建築', '金屬', '浮雕', '微紋理'],
      bestFor: '歷史器物、工藝美學、建築細節、金石雕刻與沉穩紀錄片片頭',
      nativeTransition: '斜向側光掃掠浮雕陰影',
      avoid: '扁平高對比螢光色'
    },
    {
      id: '2d:mineral-agate', name: '濾波礦物年輪斷層', universe: '有機媒材', engine: 'StatelessArtEngine', preset: 'mineral-agate',
      seekable: true, tone: 'light', fpsRhythm: '30fps 拍一',
      keywords: ['礦物', '瑪瑙', '地質', '年輪', '斷層', '時間層積', '演化', '自然', '晶體', '光學', '人文'],
      bestFor: '地質科普、歷史時間層積、生態演化、礦物與結構色專題',
      nativeTransition: '晶洞背光透射展開',
      avoid: '密集多欄文字表格'
    },
    {
      id: '2d:sdf-editorial', name: '2D 精確距離場圖解', universe: '精密儀器', engine: 'StatelessArtEngine', preset: 'sdf-editorial',
      seekable: true, tone: 'light', fpsRhythm: '30fps 拍一',
      keywords: ['ZANDCLASS_01', '圖解', '海報', '幾何', '軌道', '貝茲', '格網', '系統', '說明', '教材', '建築', '編輯'],
      bestFor: '無鋸齒工程格網搭配 2D 精確 SDF 圖解、軌道與關係說明海報、科普教材主視覺',
      nativeTransition: '貝茲曲線繪製與 SDF 圓弧掃描',
      avoid: '失控雜訊與重度暗角'
    },

    // ---- Track A-Canvas2D（5 種，100% 無狀態任意 Seek）----
    {
      id: 'c2d:flow-field', name: '流場風線', universe: '流場粒子', engine: 'GenerativeCanvasEngine', preset: 'flow-field',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 拍一',
      keywords: ['趨勢', '氣流', '金流', '氣候', '市場', '流動', '網路', '宏觀', '能量', '風向'],
      bestFor: '市場趨勢、資金流向、氣候風場、宏觀能量流動敘事',
      nativeTransition: '流線匯聚與消散',
      avoid: '靜態結構拆解'
    },
    {
      id: 'c2d:pen-plotter', name: '筆式繪圖儀', universe: '精密儀器', engine: 'GenerativeCanvasEngine', preset: 'pen-plotter',
      seekable: true, tone: 'light', fpsRhythm: '30fps 拍一',
      keywords: ['工程', '建築', '地形', '等高線', '製圖', '藍圖', '精準', '報告', '分析', '手繪', '機械'],
      bestFor: '建築工程、地形分析、精密報告、設計方法論與草圖演繹',
      nativeTransition: '機械筆尖逐線繪製',
      avoid: '暗黑霓虹元素'
    },
    {
      id: 'c2d:oscilloscope', name: '示波器數學', universe: '精密儀器', engine: 'GenerativeCanvasEngine', preset: 'oscilloscope',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 拍一',
      keywords: ['數學', '物理', '訊號', '聲波', '頻率', '演算法', '傅立葉', '硬核', '科學', '電子'],
      bestFor: '物理波動、聲學頻率、訊號處理、硬核演算法與數學原理',
      nativeTransition: '波形相位鎖定與磷光餘暉',
      avoid: '水彩或紙質元素混搭'
    },
    {
      id: 'c2d:flying-white', name: '飛白毛筆', universe: '有機媒材', engine: 'GenerativeCanvasEngine', preset: 'flying-white',
      seekable: true, tone: 'light', fpsRhythm: '12fps 拍二手作節奏',
      keywords: ['書法', '飛白', '破局', '力量', '決斷', '武俠', '一筆', '水墨', '衝擊', '轉折'],
      bestFor: '強烈轉折、金句破題、速度與力量感、東方美學重點強調',
      nativeTransition: '靜止半秒後一筆橫掃全畫面',
      avoid: '過度平滑的向量補間'
    },
    {
      id: 'c2d:firefly-swarm', name: '螢火光點群聚', universe: '流場粒子', engine: 'GenerativeCanvasEngine', preset: 'firefly-swarm',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 拍一',
      keywords: ['希望', '靈感', '群體', '星空', '微光', '社群', '結尾', '溫暖', '夜晚', '想像'],
      bestFor: '溫暖收尾、群體智慧隱喻、靈感發散與夜間氛圍敘事',
      nativeTransition: '光點散焦浮現',
      avoid: '嚴肅硬核表格頁'
    },
    {
      id: 'canvas:paper-emboss', name: '和紙紙雕陰陽刻（2D 疊層）', universe: '印刷版畫', engine: 'PaperCraft2D', preset: 'paper-emboss',
      seekable: true, tone: 'light', fpsRhythm: '12fps 拍二折紙／30fps 拍一運鏡',
      keywords: ['紙雕', '和紙', '陰陽刻', '浮雕', '剪紙', 'ZANDCLASS_01', '編輯插畫', '人文', '書籍', '手撕毛邊'],
      bestFor: 'ZANDCLASS_01 柔和和紙陰陽刻、人文刊物標題頁、手撕毛邊切卡與溫潤靜態疊層敘事',
      nativeTransition: '紙層沿受光軸柔影浮現與翻頁切換',
      avoid: '純黑硬陰影、光滑塑膠漸層與過度可愛童書比例'
    },

    // ---- Track B 確定性流體物理（5 種，固定 dt 步進）----
    {
      id: 'fluid:ink-paper', name: '活水宣紙水墨物理', universe: '有機媒材', engine: 'DeterministicFluidEngine', preset: 'ink-paper',
      seekable: 'deterministic-step', tone: 'light', fpsRhythm: '30fps 固定 dt',
      keywords: ['真實水墨', '暈染', '宣紙', '滲透', '片頭', '高階水墨', '毛筆', '藝術', '山水'],
      bestFor: '最高規格水墨片頭與章節轉場，呈現真實濕紙暈染與冷藍水暈',
      nativeTransition: '水刷掃過化開墨跡 → 自然蒸發乾燥定型',
      avoid: '超過 15 秒未分段的超長單鏡（建議長鏡採預烘焙）'
    },
    {
      id: 'fluid:fluid-reveal', name: '流體折射揭示遮罩', universe: '光學膠片', engine: 'DeterministicFluidEngine', preset: 'fluid-reveal',
      seekable: 'deterministic-step', tone: 'dark', fpsRhythm: '30fps 固定 dt',
      keywords: ['流體遮罩', '揭示', '轉場', '圖片進場', '文字液態', '互動感', '現代', '吸睛'],
      bestFor: '打破生硬切頁，以真實流體渦流推開並折射揭示主視覺或文字',
      nativeTransition: '流體密度遮罩（Fluid Reveal Mask）',
      avoid: '閱讀時間過短的密集小字'
    },
    {
      id: 'fluid:oil-slick', name: '油彩金屬流體', universe: '有機媒材', engine: 'DeterministicFluidEngine', preset: 'oil-slick',
      seekable: 'deterministic-step', tone: 'dark', fpsRhythm: '30fps 固定 dt',
      keywords: ['油彩', '潮流', '藝術', '音樂', '炫彩', '時尚', '張力', '抽象'],
      bestFor: '高張力視覺背景、時尚／潮流／音樂與抽象創意主題',
      nativeTransition: '渦流攪動變色',
      avoid: '嚴肅金融或學術簡報'
    },
    {
      id: 'fluid:smoke-veil', name: '暗室煙霧薄紗', universe: '光學膠片', engine: 'DeterministicFluidEngine', preset: 'smoke-veil',
      seekable: 'deterministic-step', tone: 'dark', fpsRhythm: '30fps 固定 dt',
      keywords: ['懸疑', '煙霧', '沉重', '歷史', '危機', '紀錄片', '暗調', '反思'],
      bestFor: '危機事件、歷史沉思、懸疑調查與沉穩暗調紀錄片氛圍',
      nativeTransition: '煙霧緩慢吞沒與散開',
      avoid: '輕快活潑的產品教學'
    },
    {
      id: 'fluid:water-caustics', name: '流體水波焦散', universe: '光學膠片', engine: 'DeterministicFluidEngine', preset: 'water-caustics',
      seekable: 'deterministic-step', tone: 'dark', fpsRhythm: '30fps 固定 dt',
      keywords: ['水面', '波紋', '折射', '海洋', '深潛', '平靜', '流動', '清澈'],
      bestFor: '水面波紋折射、深層思考隱喻、流動感強的畫面背景',
      nativeTransition: '水波盪開浮現文字',
      avoid: '與硬邊矩形卡片疊放'
    },

    // ---- Track A-3D 數學點線面（6 種，100% 無狀態任意 Seek）----
    {
      id: '3d:point-morph', name: '3D 點雲奇異變形', universe: '3D點線面', engine: 'Math3DEngine', preset: 'point-morph',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 拍一',
      keywords: ['點雲', 'AI', '大模型', '演化', '3D', '粒子', '秩序', '重組', '科技', '宇宙', '演算法'],
      bestFor: 'AI 模型演化、從混沌到秩序、概念重組與高質感科技片頭',
      nativeTransition: '數千粒子空間解體重組 + 長焦景深虛化',
      avoid: '背景點過亮干擾前景細字'
    },
    {
      id: '3d:lidar-terrain', name: 'LiDAR 地形測繪', universe: '精密儀器', engine: 'Math3DEngine', preset: 'lidar-terrain',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 拍一',
      keywords: ['LiDAR', '掃描', '地形', '地圖', '數據分布', '空間', '3D', '調查', '地理', '產業'],
      bestFor: '地理空間、數據分布山峰、產業版圖掃描與調查報導',
      nativeTransition: '雷達光帶橫掃點亮點雲',
      avoid: '手繪童趣題材'
    },
    {
      id: '3d:white-model-surface', name: '極簡白模參數曲面', universe: '3D點線面', engine: 'Math3DEngine', preset: 'white-model-surface',
      seekable: true, tone: 'light', fpsRhythm: '30fps 拍一',
      keywords: ['建築', '白模', '幾何', '曲面', '設計', '極簡', '淺色3D', '數學', '結構', '優雅'],
      bestFor: '淺色系高端科技、建築設計美學、理性而優雅的數學結構展示',
      nativeTransition: '攝影機高空推近 + 曲面駐波平息',
      avoid: '暗色高飽和霓虹字'
    },
    {
      id: '3d:geometric-lattice', name: '3D 空間拓撲晶格', universe: '3D點線面', engine: 'Math3DEngine', preset: 'geometric-lattice',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 拍一',
      keywords: ['架構', '系統', '網路', '節點', '神經網路', '生態系', '連結', '3D', '商業', 'OS'],
      bestFor: '系統架構、神經網路、商業生態系、多層節點關聯可視化',
      nativeTransition: '節點連線點亮與層級旋轉展開',
      avoid: '與雜亂 2D 流程圖同時堆疊'
    },
    {
      id: '3d:vector-streamlines', name: '3D 向量場流線', universe: '3D點線面', engine: 'Math3DEngine', preset: 'vector-streamlines',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 拍一',
      keywords: ['向量場', '磁場', '物理', '力學', '梯度', 'AI訓練', '方向', '動力', '3D'],
      bestFor: '物理磁場／力學、AI 梯度下降、驅動力與空間流向視覺化',
      nativeTransition: '流線從中心湧出並隨鏡頭環繞',
      avoid: '純人物情感敘事'
    },
    {
      id: '3d:fourier-ribbon', name: '3D 傅立葉共振光帶', universe: '3D點線面', engine: 'Math3DEngine', preset: 'fourier-ribbon',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 拍一',
      keywords: ['週期', '節奏', '共振', '音樂', '頻率', '波動', '經濟週期', '和諧', '3D'],
      bestFor: '經濟／歷史週期、聲學共振、音樂視覺與多變數交織概念',
      nativeTransition: '多股光帶諧波展開',
      avoid: '需要精準讀數的表格頁'
    },

    // ---- Track A-3D Cinematic PointCloud v3（10 種，HDR + 子幀累積 + Potree EDL + 各向異性 3DGS 高斯潑濺，100% 支援任意 Seek）----
    {
      id: 'pc:morph-sculpture', name: '電影雕塑點雲拓撲（65k）', universe: '3D點雲電影', engine: 'PointCloudEngine', preset: 'morph-sculpture',
      seekable: true, tone: 'dark', fpsRhythm: '30/60fps + SPP 4-8 子幀動態模糊',
      keywords: ['點雲', '雕塑', 'AI', '大模型', '演化', '粒子', '電影感', '片頭', '景深', '科技', '重組'],
      bestFor: '旗艦級科技片頭、AI 模型演化與美術館裝置感的長焦散景點雲變形',
      nativeTransition: '近景散景微塵拉遠揭示全景 + 3D Curl 渦流重組',
      avoid: '疊放過多裝飾性系統座標字'
    },
    {
      id: 'pc:sunset-harbor-city', name: '落日水岸點雲城市（85k）', universe: '3D點雲電影', engine: 'PointCloudEngine', preset: 'sunset-harbor-city',
      seekable: true, tone: 'dark', fpsRhythm: '30/60fps + SPP 4-8 子幀',
      keywords: ['城市', '水岸', '夕陽', '落日', '天際線', '建築群', '紀錄片', '敘事', '形象片', '點雲', '電影'],
      bestFor: '城市發展、產業故事、品牌形象片頭與高氛圍感黃金時刻敘事鏡頭',
      nativeTransition: '碼頭近景剪影推軌拉開至水岸天際線與夕陽耀光',
      avoid: '高飽和霓虹紫配色破壞黃金時刻光影'
    },
    {
      id: 'pc:ink-shanshui-cloud', name: '宣紙水墨山水點雲（75k）', universe: '3D點雲電影', engine: 'PointCloudEngine', preset: 'ink-shanshui-cloud',
      seekable: true, tone: 'light', fpsRhythm: '30fps + 宣紙微滲邊後製',
      keywords: ['山水', '水墨', '宣紙', '點雲', '東方', '留白', '文化', '詩意', '歷史', '哲思', '淺色'],
      bestFor: '結合 3D 空間視差與宣紙留白的東方文化、人物專題與沉靜哲思片頭',
      nativeTransition: '近景蒼松懸崖橫移推開中遠景雲霧群峰',
      avoid: '開啟數位 Bloom 發光或霓虹色點'
    },
    {
      id: 'pc:lidar-topography', name: '精密 LiDAR 地形點雲（70k）', universe: '3D點雲電影', engine: 'PointCloudEngine', preset: 'lidar-topography',
      seekable: true, tone: 'dark', fpsRhythm: '30/60fps + SPP 4-8',
      keywords: ['LiDAR', '地形', '測繪', '峽谷', '地圖', '產業版圖', '數據分布', '雷達', '調查', '點雲'],
      bestFor: '地理測繪、宏觀數據地形峰谷、產業與能源調查報導',
      nativeTransition: '等高線雷達掃描光帶橫掃山脊',
      avoid: '廉價浮貼儀表板框'
    },
    {
      id: 'pc:architect-pavilion', name: '極簡建築白模點雲（60k）', universe: '3D點雲電影', engine: 'PointCloudEngine', preset: 'architect-pavilion',
      seekable: true, tone: 'light', fpsRhythm: '30fps + 建築紙紋後製',
      keywords: ['建築', '白模', '設計', '極簡', '結構', '薄殼', '工程', '繪圖儀', '淺色3D', '點雲'],
      bestFor: '建築空間美學、硬體／系統結構解說與極簡高端設計報告',
      nativeTransition: '低角度柱列特寫拉高俯瞰雙曲薄殼屋頂',
      avoid: '暗黑發光霓虹字'
    },
    {
      id: 'pc:attractor-nebula', name: '奇異吸引子流場點雲（80k）', universe: '3D點雲電影', engine: 'PointCloudEngine', preset: 'attractor-nebula',
      seekable: true, tone: 'dark', fpsRhythm: '30/60fps + SPP 8 絲綢快門拖尾',
      keywords: ['奇異吸引子', '混沌', '流場', '物理', '演算法', '複雜系統', '金流', '能量', '神經網路', '點雲'],
      bestFor: '演算法動力、複雜系統、宏觀資金與資訊流動的絲綢動態模糊視覺',
      nativeTransition: '高速軌道微粒拉出 180° 快門光絲環繞推焦',
      avoid: '停滯無變化的靜態畫面'
    },

    // ---- Track A-3D 立體書／紙雕微縮（選配第 7 風格宇宙，雙模零 CDN / 本機 Three.js 轉接）----
    {
      id: 'diorama:harbor-town', name: '3D 紙雕海港小鎮（立體書）', universe: '立體紙雕微縮', engine: 'PaperDiorama3D', preset: 'harbor-town',
      seekable: true, tone: 'light', fpsRhythm: '30fps 鉸鏈彈簧折起',
      keywords: ['立體書', '紙雕', '微縮', '小鎮', '海港', '故事書', '模型', 'papercraft', 'diorama', '手作'],
      bestFor: '品牌故事開場、城市／地方主題微縮立體書與溫潤手作模型動畫',
      nativeTransition: '建築與山丘依序沿鉸鏈彈起 + 鏡頭微距推軌',
      avoid: '混入 ZANDCLASS_01 預設知性期刊主風格或加上塑膠鏡面高光'
    },
    {
      id: 'diorama:science-magnet', name: '3D 科普紙雕教具（磁鐵與磁力線）', universe: '立體紙雕微縮', engine: 'PaperDiorama3D', preset: 'science-magnet',
      seekable: true, tone: 'light', fpsRhythm: '30fps 鉸鏈彈簧折起',
      keywords: ['教材', '課綱', '自然', '科學', '磁鐵', '國小', '教具', '立體書', '科普', 'doctor-spark'],
      bestFor: '108 課綱自然與數學單元（如 Doctor Spark 教材）的立體折疊教具動畫',
      nativeTransition: '教具零件從平面工作台分層立起演示原理',
      avoid: '閱讀停留過短（請以 readcheck --preset elementary 驗證）'
    },
    {
      id: 'diorama:mineral-pavilion', name: '3D 和紙礦物微縮亭閣', universe: '立體紙雕微縮', engine: 'PaperDiorama3D', preset: 'mineral-pavilion',
      seekable: true, tone: 'light', fpsRhythm: '30fps 沉靜鉸鏈立起',
      keywords: ['和紙', '微縮', '亭閣', '建築', '礦物色', '立體紙雕', '空間秩序'],
      bestFor: '克制低飽和礦物色盤的立體和紙建築微縮與章節空間過場',
      nativeTransition: '遠山階梯浮雕與主亭閣平穩升起',
      avoid: '過度移軸模糊或高飽和色彩'
    },
    {
      id: 'diorama:forest-diorama', name: '3D 微縮森林紙雕故事書', universe: '立體紙雕微縮', engine: 'PaperDiorama3D', preset: 'forest-diorama',
      seekable: true, tone: 'light', fpsRhythm: '30fps 鉸鏈彈簧折起',
      keywords: ['森林', '自然', '生態', '環境', '童書', '紙雕', '木橋', '微縮模型'],
      bestFor: '生態環境、自然探索、童書敘事與溫暖手作感短影音',
      nativeTransition: '多層遠山與十字插卡松林由遠而近依序翻起',
      avoid: '純黑死影與螢光草綠'
    },
    {
      id: 'pc:typo-point-morph', name: '3D 文字點雲凝聚（自訂字卡）', universe: '3D點雲電影', engine: 'PointCloudEngine', preset: 'typo-point-morph',
      seekable: true, tone: 'dark', fpsRhythm: '30/60fps + SPP 4-8',
      keywords: ['片頭字卡', '標題', '文字', '金句', '品牌名', '字體', '點雲文字', '開場', '轉場'],
      bestFor: '將任意繁體中文或英文標題化為 48,000 顆 3D 體積微粒，從星環渦流凝聚成字',
      nativeTransition: '3D Curl 渦流由左至右波浪凝聚成銳利立體字形',
      avoid: '一次塞入超過 12 字的長段落'
    },
    {
      id: 'pc:image-depth-cloud', name: '圖片 2.5D 深度點雲浮雕', universe: '3D點雲電影', engine: 'PointCloudEngine', preset: 'image-depth-cloud',
      seekable: true, tone: 'dark', fpsRhythm: '30/60fps + SPP 4-8',
      keywords: ['圖片轉點雲', '照片', '深度浮雕', '2.5D', '視覺轉譯', '人物', '風景', '插畫', '點雲'],
      bestFor: '將任意照片、插畫、Logo 或概念圖即時轉譯為具法線光影與長焦景深的 3D 點雲雕塑',
      nativeTransition: '點雲從微霧粒子凝聚成具深度視差的立體畫面',
      avoid: '過度雜亂低解析度的網格截圖'
    },
    {
      id: 'pc:incense-smoke-wisps', name: '沉香層流煙霧微粒（100k）', universe: '3D點雲電影', engine: 'PointCloudEngine', preset: 'incense-smoke-wisps',
      seekable: true, tone: 'dark', fpsRhythm: '30/60fps + SPP 4-8 絲滑捲曲動態模糊',
      keywords: ['煙霧', '薰香', '空氣', '禪意', '氣息', '層流', '捲曲', '沉靜', '氛圍', '冥想', '茶道'],
      bestFor: '極致沉靜與空靈氛圍片頭、東方茶道／香道意象、品牌高端空氣感過場背景',
      nativeTransition: '餘燼層流緩緩升起分裂為五股煙絲並化為 3D 捲曲青煙',
      avoid: '節奏急促或硬邊高對比資訊卡片'
    },
    {
      id: 'pc:gaussian-splat-scene', name: '3D 高斯潑濺雕塑（.splat/.ply）', universe: '3D點雲電影', engine: 'PointCloudEngine', preset: 'gaussian-splat-scene',
      seekable: true, tone: 'dark', fpsRhythm: '30/60fps + 動態 16-bit 排序 + EWA 橢球',
      keywords: ['3DGS', '高斯潑濺', 'splat', 'ply', '實景掃描', '各向異性', '產品展示', '雕塑', '實拍轉3D', '空間掃描'],
      bestFor: '渲染真實世界掃描的 .splat / .ply 3DGS 模型或各向異性絲綢橢球雕塑，結合電影運鏡與解構轉場',
      nativeTransition: '3D 高斯橢球從捲曲粒子流凝聚成實景或空間互鎖雕塑',
      avoid: '將過多無序 2D 貼字壓在實景掃描主體上'
    },

    // ---- Track MG v6.1｜全套 15 種零依賴 2D MG 視覺風格包（移植自 MIT mg-styles-15 路線）----
    {
      id: 'mg:flat-vector', name: '扁平向量幾何彈跳（Flat Vector）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'flat-vector',
      seekable: true, tone: 'light', fpsRhythm: '30fps 擠壓拉伸彈跳',
      keywords: ['扁平', '向量', '幾何', '活潑', '品牌', '片頭', '產品', 'flat-vector'],
      bestFor: '高飽和純色幾何、Squash & Stretch 活潑動態品牌與產品片頭',
      nativeTransition: '幾何圓球撞擊波紋切換',
      avoid: '暗黑寫實與複雜紋理'
    },
    {
      id: 'mg:line-art', name: '一筆畫極簡線條（One-Line Art）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'line-art',
      seekable: true, tone: 'light', fpsRhythm: '30fps 連續路徑形變',
      keywords: ['一筆畫', '線條', '極簡', '概念', '哲學', '品牌', '片頭', '演繹', 'line-art'],
      bestFor: '抽象概念演繹、極簡品牌片頭、單線串聯起承轉合的哲思短片',
      nativeTransition: '筆尖延續為下一鏡輪廓',
      avoid: '複雜多圖拼盤'
    },
    {
      id: 'mg:isometric', name: '等軸 2.5D 幾何生長（Isometric 2.5D）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'isometric',
      seekable: true, tone: 'light', fpsRhythm: '30fps 積木錯峰升起',
      keywords: ['等軸', '2.5D', '城市', '架構', '系統', '積木', '商業模型', '空間', 'isometric'],
      bestFor: '零 Three.js 負擔的等軸架構圖解、商業生態演進與系統模組生長動畫',
      nativeTransition: '等軸地塊波浪翻起',
      avoid: '無規則雜亂透視混用'
    },
    {
      id: 'mg:clay-3d-soft', name: '柔和 3D 黏土質感（Soft Clay 3D）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'clay-3d-soft',
      seekable: true, tone: 'light', fpsRhythm: '30fps 柔影緩浮',
      keywords: ['3D', '黏土', '柔和', 'C4D', 'Blender', '質感', '產品', '球體', 'clay'],
      bestFor: '柔和磨砂 3D 球體與柔影質感片頭、高端消費品與現代品牌視覺',
      nativeTransition: '柔和球體景深推入',
      avoid: '硬邊像素與高噪點雜訊'
    },
    {
      id: 'mg:cel-boil', name: '逐幀手繪沸騰線（Cel Boil）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'cel-boil',
      seekable: true, tone: 'light', fpsRhythm: '12fps 拍二手繪沸騰線',
      keywords: ['手繪', '沸騰線', '手作', '溫度', 'ZANDCLASS_01', '人文', '插畫', '心理', '溫暖', 'cel-boil'],
      bestFor: '具備真實筆觸抖動、紙齒與墨塵的手作溫度 MG，與 ZANDCLASS_01 人文心理題材高度契合',
      nativeTransition: '墨跡覆蓋與紙面翻轉',
      avoid: '冰冷高光金屬質感'
    },
    {
      id: 'mg:collage', name: '編輯拼貼剪報停格（Editorial Collage）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'collage',
      seekable: true, tone: 'light', fpsRhythm: '7.5fps 停格拼貼感',
      keywords: ['拼貼', '剪報', '報紙', '編輯', '雜誌', '評論', '歷史', '人物誌', '停格', 'ZANDCLASS_01', 'collage'],
      bestFor: '東方法式編輯動態插畫、社會評論、深度人物誌與歷史事件拆解',
      nativeTransition: '撕紙條帶掃場與剪報疊貼',
      avoid: '過度平滑的 3D 漸層'
    },
    {
      id: 'mg:liquid-2d', name: '2D 扁平液滴融合（Flat Liquid）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'liquid-2d',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 粘稠流體張力',
      keywords: ['液態', '水滴', '融合', '分裂', '扁平流體', '品牌', 'liquid-2d'],
      bestFor: '有機概念分裂與匯聚、流暢現代感扁平液態 MG 短片',
      nativeTransition: '液滴拉絲融合',
      avoid: '死板直角網格'
    },
    {
      id: 'mg:morph-pure', name: '一形萬象向量形變（Pure Morph）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'morph-pure',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 連續拓撲形變',
      keywords: ['形變', '變形', '轉化', '演化', '一形萬象', 'morph'],
      bestFor: '以純幾何拓撲連續形變表達概念演化、抽象主題與高質感片頭',
      nativeTransition: '圖形直接拓撲變形為下一鏡主體',
      avoid: '寫實照片雜亂拼貼'
    },
    {
      id: 'mg:bauhaus', name: '包豪斯幾何構成（Bauhaus Grid）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'bauhaus',
      seekable: true, tone: 'light', fpsRhythm: '30fps 嚴謹拍點幾何',
      keywords: ['包豪斯', '幾何', '構成', '設計', '轉場', '章節', 'bauhaus'],
      bestFor: '高節奏章節卡、設計方法論、原色幾何構成與格線美學',
      nativeTransition: '原色幾何色塊遮罩掃場',
      avoid: '過度細碎寫實照片'
    },
    {
      id: 'mg:synthwave', name: '80s Synthwave 霓虹（Synthwave VHS）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'synthwave',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 透視格網＋色差',
      keywords: ['復古', '80s', '霓虹', 'VHS', '賽博', '音樂', 'synthwave'],
      bestFor: '復古科技、電音節奏、懷舊遊戲與 80 年代美學片頭',
      nativeTransition: 'VHS 雜訊掃描切場',
      avoid: '素雅和紙水墨'
    },
    {
      id: 'mg:aurora-glass', name: '彌散漸層玻璃擬態（Aurora Glass）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'aurora-glass',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 極光緩流＋毛玻璃',
      keywords: ['極光', '玻璃擬態', 'AI', '發表會', '高端', '科技', 'aurora', 'glass'],
      bestFor: 'AI 產品發表、現代科技簡報、高端軟體形象與通透毛玻璃卡片',
      nativeTransition: '極光柔和覆蓋換頁',
      avoid: '粗糙手工塗鴉'
    },
    {
      id: 'mg:hanazi-9x16', name: '綜藝多層描邊花字（Variety Hanazi）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'hanazi-9x16',
      seekable: true, tone: 'light', fpsRhythm: '30fps 彈跳多層描邊',
      keywords: ['花字', '綜藝', '豎屏', '短影音', '9:16', 'Reels', 'TikTok', '活潑', 'hanazi'],
      bestFor: '9:16 短影音口播、高情緒張力吐槽與明快綜藝節奏字幕卡',
      nativeTransition: '放射狀閃切與彈跳縮放',
      avoid: '沉靜學術紀錄片'
    },
    {
      id: 'mg:paperclip', name: '粗描邊貼紙人科普（Paperclip MG）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'paperclip',
      seekable: true, tone: 'light', fpsRhythm: '30fps 彈性貼紙節奏',
      keywords: ['貼紙', '科普', '教材', '108課綱', '國小', '趣味', '漫畫', '教學', 'doctor-spark', 'paperclip'],
      bestFor: '輕鬆趣味科普、108 課綱自然與生活教材、明快易懂的知識短片',
      nativeTransition: '貼紙彈跳落位與卡片翻頁',
      avoid: '沉重低飽和悲傷題材'
    },
    {
      id: 'mg:pixel', name: '8-bit 像素冒險（Pixel Quest CRT）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'pixel',
      seekable: true, tone: 'dark', fpsRhythm: '10fps 精靈步進＋CRT 掃描線',
      keywords: ['像素', '遊戲', '8-bit', '復古', '冒險', 'pixel', 'CRT'],
      bestFor: '遊戲開發解析、趣味知識闖關、復古電玩風格章節過場',
      nativeTransition: '像素化馬賽克切換',
      avoid: '柔焦抗鋸齒字體混搭'
    },
    {
      id: 'mg:cyber-hud', name: '賽博戰術 HUD 雷達（Cyber HUD / FUI）', universe: '2D MG 風格包', engine: 'MGStylesPack', preset: 'cyber-hud',
      seekable: true, tone: 'dark', fpsRhythm: '30fps 雷達鎖定遙測',
      keywords: ['賽博', 'HUD', 'FUI', '雷達', '科技', '數據', '軍事', '鎖定', 'cyber-hud'],
      bestFor: '硬核科技解密、工程數據儀表、目標追蹤與精密戰術介面片頭',
      nativeTransition: '雷達掃描鎖定與故障閃切',
      avoid: '和紙水墨溫潤題材'
    }
  ];

  /**
   * 依自然語言描述／關鍵字與選填條件（tone: 'light'|'dark', seekableOnly: boolean）
   * 自動為 AI 推薦最理想的視覺呈現組合（回傳排序後的前 N 名）。
   */
  function recommendStyles(queryText = '', options = {}) {
    const q = String(queryText || '').toLowerCase();
    const toneFilter = options.tone || null;
    const seekableOnly = Boolean(options.seekableOnly);
    const limit = options.limit || 4;

    const scored = CATALOG.filter((item) => {
      if (toneFilter && item.tone !== toneFilter) return false;
      if (seekableOnly && item.seekable !== true) return false;
      return true;
    }).map((item) => {
      let score = 0;
      const matched = [];
      for (const kw of item.keywords) {
        if (q.includes(kw.toLowerCase())) {
          score += 3;
          matched.push(kw);
        }
      }
      if (q.includes(item.universe.toLowerCase())) score += 2;
      if (q.includes(item.name.toLowerCase())) score += 4;
      // 基礎多樣性微權重：確保即使空查詢也能回傳具代表性的組合
      return { ...item, score, matchedKeywords: matched };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  const api = { CATALOG, recommendStyles, getById: (id) => CATALOG.find((x) => x.id === id) || null };
  root.StyleDirector = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
