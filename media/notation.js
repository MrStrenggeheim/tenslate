'use strict';

// Fill colors, border colors and shapes are shared by insertion previews, boards and exports.
const roles = {
  tensor:   {label:'Tensor',   shape:'rect',     light:['#e0eae5','#536d60'], dark:['#30463d','#a1b5a8']},
  state:    {label:'State',    shape:'rect',  light:['#dce9d1','#537044'], dark:['#344b31','#accc92']},
  operator: {label:'Operator', shape:'diamond',  light:['#dbe8ef','#496b80'], dark:['#2d4554','#9fc7df']},
  isometry: {label:'Isometry', shape:'triangle', light:['#ccebe1','#316f62'], dark:['#254d43','#85cdb9']},
  unitary:  {label:'Unitary',  shape:'rect',     light:['#e8e0ee','#715b81'], dark:['#493c50','#c5abd6']},
  copy:     {label:'COPY / δ', shape:'ellipse',  light:['#d5dcdb','#465854'], dark:['#394542','#b8c7c1']},
  identity: {label:'Identity', shape:'wire',     light:['#e0eae5','#536d60'], dark:['#30463d','#a1b5a8']},
  spectrum: {label:'Spectrum', shape:'diamond',  light:['#f2e4c4','#806a3c'], dark:['#50452d','#dbc18a']},
};
const primitives = {
  scalar:   {label:'Scalar',       symbol:'s', role:'tensor',   size:[2,2], sides:[]},
  vector:   {label:'Vector',       symbol:'v', role:'state',    size:[2,2], sides:['bottom']},
  matrix:   {label:'Matrix',       symbol:'M', role:'tensor',   size:[2,2], sides:['left','right']},
  order3:   {label:'Order-3 tensor', symbol:'T', role:'tensor', size:[2,2], sides:['left','right','bottom']},
  operator: {label:'Operator',     symbol:'O', role:'operator', size:[3,2], sides:['top','bottom']},
  identity: {label:'Identity',     symbol:'I', role:'identity', size:[2,1], sides:['left','right']},
  copy:     {label:'COPY / delta', symbol:'δ', role:'copy',     size:[1,1], sides:['top','bottom','bottom']},
  isometry: {label:'Isometry',     symbol:'W', role:'isometry', size:[2,2], sides:['top','bottom','bottom']},
  unitary:  {label:'Unitary',      symbol:'U', role:'unitary',  size:[3,2], sides:['top','top','bottom','bottom']},
};
function appearance(node, definition, tensorShape) {
  const role = [node.notation, definition?.role, node.kind].find(key =>
    typeof key === 'string' && Object.hasOwn(roles,key)) || 'tensor';
  const round = tensorShape === 'round' && Array.isArray(node.axes) && (role === 'state' || role === 'tensor');
  return {role, ...roles[role], shape:definition || node.shape || (round ? 'ellipse' : roles[role].shape)};
}
function notationUsage(board, id) {
  const instances = state => state.nodes.filter(node => node.kind === id).length;
  let savedInstances = 0;
  for (const sequence of board.sequences || []) {
    for (const frame of sequence.frames) savedInstances += instances(frame.state);
  }
  return {liveInstances:instances(board), savedInstances};
}
const notation = {roles, primitives, appearance, notationUsage};
if (typeof module !== 'undefined' && module.exports) module.exports = notation;
else window.AxonquillNotation = notation;
