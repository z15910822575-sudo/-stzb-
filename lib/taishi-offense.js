'use strict';
const cfg=require('../config/taishi-offense.json');
const spread=(index,range)=>((Math.abs(Number(index)||0)*7919)%Math.max(1,range));
const rest=index=>cfg.restSeconds+spread(index,cfg.restSpreadSeconds);
const travel=distance=>Math.max(cfg.travelSecondsPerGrid,Math.min(cfg.maxTravelSeconds,Math.ceil(distance*cfg.travelSecondsPerGrid)));
module.exports={cfg,spread,rest,travel};
