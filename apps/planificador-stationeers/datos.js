'use strict';
/* Catálogo de piezas y costes, tomados de stationeers-wiki.com.
   Los iconos NO se incluyen: la aplicación los descarga de la wiki en el primer uso. */
const WIKI = 'https://stationeers-wiki.com/images/';

/* Objetos que se fabrican. ing: lingotes por unidad (null = la wiki no lo indica). */
const ITEMS = {
  ironFrame:  {n:'Iron Frames',            ico:'ItemIronFrames.png',  ing:{iron:4}},
  steelFrame: {n:'Steel Frames',           ico:'ItemSteelFrames.png', ing:{steel:2}},
  ironSheet:  {n:'Iron Sheets',            ico:'ItemIronSheets.png',  ing:{iron:1}},
  steelSheet: {n:'Steel Sheets',           ico:'ItemSteelSheets.png', ing:{steel:.5}},
  glass:      {n:'Glass Sheets',           ico:'ItemGlassSheets.png', ing:{silicon:2}},
  plastic:    {n:'Plastic Sheets',         ico:'ItemPlasticSheets.png', ing:{silicon:.5}},
  astroSheet: {n:'Astroloy Sheets',        ico:'ItemAstroloySheets.png', ing:null},
  stellGlass: {n:'Stellite Glass Sheets',  ico:'ItemStelliteGlassSheets.png', ing:null},
  kitIronWall:{n:'Kit (Iron Wall)',        ico:'ItemKitWallIron.png', ing:{iron:1}},
  kitWall:    {n:'Kit (Wall)',             ico:'ItemKitWall.png',     ing:{steel:1}},
  kitFlat:    {n:'Kit (Flat Wall)',        ico:'ItemKitWallFlat.png', ing:{steel:1}},
  kitGeo:     {n:'Kit (Geometric Wall)',   ico:'ItemKitWallGeometry.png', ing:{steel:1}},
  kitArch:    {n:'Kit (Arched Wall)',      ico:'ItemKitWallArch.png', ing:{steel:1}},
  kitReinf:   {n:'Kit (Reinforced Walls)', ico:'ItemKitReinforcedWindows.png', ing:{astroloy:2}},
  kitDoor:    {n:'Kit (Door)',             ico:'ItemKitDoor.png',     ing:{iron:7,copper:3}},
  kitAirlock: {n:'Kit (Airlock)',          ico:'StructureAirlock.png', ing:{steel:15,copper:5,gold:5}},
  kitBlast:   {n:'Kit (Blast Door)',       ico:'ItemKitBlastDoor.png', ing:{steel:15,copper:3}},
  activeVent: {n:'Active Vent',            ico:'ItemActiveVent.png',  ing:{iron:5,gold:1,copper:5}},
  passiveVent:{n:'Passive Vent',           ico:'ItemPassiveVent.png', ing:{iron:3}},
  apc:        {n:'Area Power Control',     ico:'ItemAreaPowerControl.png', ing:{iron:5,copper:2,solder:3}},
};
const INGOTS = {
  iron:{n:'Hierro',ico:'ItemIronIngot.png',ore:'iron'}, steel:{n:'Acero',ico:'ItemSteelIngot.png'},
  copper:{n:'Cobre',ico:'ItemCopperIngot.png',ore:'copper'}, gold:{n:'Oro',ico:'ItemGoldIngot.png',ore:'gold'},
  silicon:{n:'Silicio',ico:'ItemSiliconIngot.png',ore:'silicon'}, solder:{n:'Solder',ico:'ItemSolderIngot.png'},
  astroloy:{n:'Astroloy',ico:'ItemAstroloyIngot.png'},
};
const ORES = {
  iron:{n:'Mena de hierro',ico:'ItemIronOre.png'}, copper:{n:'Mena de cobre',ico:'ItemCopperOre.png'},
  gold:{n:'Mena de oro',ico:'ItemGoldOre.png'}, silicon:{n:'Mena de silicio',ico:'ItemSiliconOre.png'},
  coal:{n:'Carbón',ico:'ItemCoalOre.png'},
};
/* layer: cell = ocupa la casilla de 2 m; face = va en una cara; dev = equipo en la rejilla de 0,5 m.
   st: lo que añade cada fase de construcción. La última fase es la pieza completa. */
const PIECES = {
  frame_iron:  {layer:'cell',g:'Frames',n:'Frame de hierro',c:'#a8623f',d:'#6d3a21',it:'ironFrame', st:[{ironFrame:1},{ironSheet:1},{ironSheet:1}]},
  frame_steel: {layer:'cell',g:'Frames',n:'Frame de acero', c:'#6f8496',d:'#3f505e',it:'steelFrame',st:[{steelFrame:1},{steelSheet:1},{steelSheet:1}]},
  wall_iron:   {layer:'face',k:'wall',g:'Paredes',n:'Pared de hierro',  c:'#b0683f',it:'kitIronWall',st:[{kitIronWall:1},{ironSheet:1}]},
  wall_comp:   {layer:'face',k:'wall',g:'Paredes',n:'Pared composite',  c:'#7d8d9b',it:'kitWall',st:[{kitWall:1},{plastic:1}]},
  wall_flat:   {layer:'face',k:'wall',g:'Paredes',n:'Pared lisa',       c:'#8a86a8',it:'kitFlat',st:[{kitFlat:1},{steelSheet:1}]},
  wall_geo:    {layer:'face',k:'wall',g:'Paredes',n:'Pared geométrica', c:'#5f8f83',it:'kitGeo', st:[{kitGeo:1},{steelSheet:1}]},
  wall_arch:   {layer:'face',k:'wall',g:'Paredes',n:'Pared arqueada',   c:'#94885c',it:'kitArch',st:[{kitArch:1},{steelSheet:1}]},
  wall_reinf:  {layer:'face',k:'wall',g:'Paredes',n:'Pared reforzada',  c:'#a34f6d',it:'kitReinf',st:[{kitReinf:1},{astroSheet:1,steelSheet:1}]},
  win_iron:    {layer:'face',k:'win', g:'Ventanas',n:'Ventana de hierro',  c:'#2f9fc4',it:'kitIronWall',st:[{kitIronWall:1},{ironSheet:1},{glass:1}]},
  win_comp:    {layer:'face',k:'win', g:'Ventanas',n:'Ventana composite',  c:'#35aeb8',it:'kitWall',st:[{kitWall:1},{plastic:1},{glass:1}]},
  win_reinf:   {layer:'face',k:'win', g:'Ventanas',n:'Ventana reforzada',  c:'#4b7fe0',it:'kitReinf',st:[{kitReinf:1},{plastic:1,stellGlass:1}]},
  door_comp:   {layer:'face',k:'door',g:'Puertas',n:'Puerta composite', c:'#e09a1f',it:'kitDoor',ico:'StructureCompositeDoor.png',st:[{kitDoor:1},{plastic:1},{glass:1}]},
  door_glass:  {layer:'face',k:'door',g:'Puertas',n:'Puerta de cristal',c:'#e0b52f',it:'kitDoor',st:[{kitDoor:1}]},
  door_roll:   {layer:'face',k:'door',g:'Puertas',n:'Persiana (Roll Cover)',c:'#c98a4a',it:'kitDoor',st:[{kitDoor:1}]},
  door_hatch:  {layer:'face',k:'door',g:'Puertas',n:'Trampilla manual', c:'#cf7a2e',it:'kitDoor',st:[{kitDoor:1}]},
  door_airlock:{layer:'face',k:'door',g:'Puertas',n:'Puerta Airlock',   c:'#df7a1c',it:'kitAirlock',st:[{kitAirlock:1},{steelSheet:2},{plastic:2}]},
  door_blast:  {layer:'face',k:'door',g:'Puertas',n:'Puerta blindada (Blast Door)',c:'#d4572a',it:'kitBlast',st:[{kitBlast:1}]},
  vent_active: {layer:'dev',g:'Equipo',n:'Ventilación activa',a:'VA',c:'#2f8f5b',it:'activeVent', st:[{activeVent:1}]},
  vent_passive:{layer:'dev',g:'Equipo',n:'Ventilación pasiva',a:'VP',c:'#4d7fc2',it:'passiveVent',st:[{passiveVent:1}]},
  apc:         {layer:'dev',g:'Equipo',n:'Area Power Control', a:'APC',c:'#a855b8',it:'apc',st:[{apc:1}]},
};
/* Airlock de ejemplo: 3 × 1 × 3 casillas, con el hueco en el centro. */
const AIRLOCK = {
  cells:{'1,0,0':{t:'frame_steel',s:3},'1,0,2':{t:'frame_steel',s:3},'0,0,1':{t:'frame_steel',s:3},'2,0,1':{t:'frame_steel',s:3}},
  faces:{'1,0,1,y':{t:'door_comp',s:3},'1,1,1,y':{t:'door_comp',s:3}},
  devs:{'1,0,1,0,1,3':{t:'vent_active',s:1},'1,0,1,3,1,3':{t:'vent_active',s:1},
        '1,0,1,0,2,0':{t:'vent_passive',s:1},'1,0,1,3,2,0':{t:'vent_passive',s:1},'1,0,1,0,0,2':{t:'apc',s:1}},
};
/* Ruta de cada icono dentro de images/ (MediaWiki la deriva del nombre). */
const ICON_DIR = {
  'ItemActiveVent.png':'d/d6/',
  'ItemAreaPowerControl.png':'3/31/',
  'ItemAstroloyIngot.png':'c/cb/',
  'ItemAstroloySheets.png':'7/73/',
  'ItemCoalOre.png':'d/d3/',
  'ItemCopperIngot.png':'5/56/',
  'ItemCopperOre.png':'9/9a/',
  'ItemGlassSheets.png':'0/08/',
  'ItemGoldIngot.png':'c/cc/',
  'ItemGoldOre.png':'0/05/',
  'ItemIronFrames.png':'6/6b/',
  'ItemIronIngot.png':'1/1c/',
  'ItemIronOre.png':'1/16/',
  'ItemIronSheets.png':'3/34/',
  'ItemKitBlastDoor.png':'f/f8/',
  'ItemKitDoor.png':'b/b7/',
  'ItemKitReinforcedWindows.png':'3/33/',
  'ItemKitWall.png':'4/4b/',
  'ItemKitWallArch.png':'d/d2/',
  'ItemKitWallFlat.png':'a/a5/',
  'ItemKitWallGeometry.png':'3/3e/',
  'ItemKitWallIron.png':'1/18/',
  'ItemPassiveVent.png':'5/54/',
  'ItemPlasticSheets.png':'0/04/',
  'ItemSiliconIngot.png':'c/cd/',
  'ItemSiliconOre.png':'6/60/',
  'ItemSolderIngot.png':'c/c1/',
  'ItemSteelFrames.png':'0/0b/',
  'ItemSteelIngot.png':'c/cc/',
  'ItemSteelSheets.png':'2/20/',
  'ItemStelliteGlassSheets.png':'e/e1/',
  'StructureAirlock.png':'4/4a/',
  'StructureCompositeDoor.png':'d/d2/',
};
