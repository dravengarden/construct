// Add actual typed Model controls to a copy of the repository's adopter
// conformance project. The immutable P1 screenshot stories stay untouched.
import fs from 'node:fs';
import path from 'node:path';

export function installControls(root: string) {
  const file = (name: string) => path.join(root, name);
  const put = (name: string, source: string) => fs.writeFileSync(file(name), source);
  const read = (name: string) => fs.readFileSync(file(name), 'utf8');
  put(
    'example/task.model.ts',
    read('example/task.model.ts') +
      `
export const normalizedSelection=Atom.writable(get=>get(selection),(ctx,value:number)=>ctx.set(selection,value===5?4:value));
export const enabled=Atom.make(false);
export const density=Atom.make<'regular'|'dense'>('regular');
export const countStep=Atom.make(0);
export const label=Atom.make('local');
`,
  );
  put(
    '.storybook/preview.tsx',
    read('.storybook/preview.tsx')
      .replace(
        'type ConstructParameters, fixtureAnnotation',
        'type ConstructParameters, bindSetting, fixtureAnnotation',
      )
      .replace(
        "    fixtures: marker('preview'),",
        '    fixtures: marker(\'preview\'), controls:{settings:[bindSetting(selection,{key:"selection",label:"Preview selection",type:"number",min:0,max:100})]},',
      ),
  );
  let story = read('example/task.stories.tsx')
    .replace('import { emptyFixture,', 'import { bindAction, bindSetting, emptyFixture,')
    .replace(
      "import { selection } from './task.model';",
      "import { selection, normalizedSelection, enabled, density, countStep, label } from './task.model';\nimport { Effect } from 'effect';\nimport { Tasks } from './task.service';\nimport { ReadUnavailable } from './task.domain';",
    )
    .replace(
      "    parameters: { construct: { bar: [{ type: 'Bar', id: 'root', children: [] }] } },",
      "    controls:{settings:[bindSetting(selection,{key:'selection',label:'Meta selection',type:'number',min:0,max:100})]},",
    );
  story += `
export const ControlsBase=meta.story({
 ...scene({fixtureName:'base',fixtures:Base,alternatives,latency,failures, atoms:[seed(selection,0)],
 controls:{
 settings:[
 bindSetting(selection,{key:'selection',label:'Story selection',type:'number',min:0,max:50,step:1}),
 bindSetting(enabled,{key:'enabled',label:'Enabled',type:'boolean'}),
 bindSetting(density,{key:'density',label:'Density',type:'select',options:['regular','dense']}),
 bindSetting(countStep,{key:'steps',label:'Even steps',type:'number',min:0,max:10,step:2}),
 bindSetting(label,{key:'label',label:'Label',type:'text'}),
 ],
 actions:[
 bindAction({key:'bump',label:'Bump'},registry=>Effect.gen(function*(){yield* Tasks;yield* Effect.sleep(40);registry.update(selection,n=>n+1)})),
 bindAction({key:'fail',label:'Fail action'},registry=>Effect.gen(function*(){registry.set(selection,8);yield* new ReadUnavailable({message:'Action failed after state change'})})),
 bindAction({key:'disabled',label:'Disabled action',enabled:false},registry=>Effect.sync(()=>registry.set(selection,99))),
 bindAction({key:'slow',label:'Slow action'},registry=>Effect.gen(function*(){yield* Effect.sleep(400);registry.update(selection,n=>n+1)})),
 ]},
 parameters:{construct:{bar:[
 {type:'Bar',id:'root',children:['count','enabled','density','bump','danger','disabled','missing']},
 {type:'Stepper',id:'count',label:'Selection',bind:'settings.selection',min:0,max:20,step:1,pin:'bar'},
 {type:'Toggle',id:'enabled',label:'Enabled',bind:'settings.enabled'},
 {type:'Select',id:'density',label:'Density',bind:'settings.density'},
 {type:'Action',id:'bump',label:'Bump',action:'bump'},
 {type:'Action',id:'danger',label:'Danger action',action:'bump',tone:'danger',confirm:'Apply this action?'},
 {type:'Action',id:'disabled',label:'Disabled action',action:'disabled',pin:'menu'},
 {type:'Toggle',id:'missing',label:'Missing target',bind:'settings.missing',pin:'menu'},
 ]}}}),
 args:{title:'Controls'},render:({title})=><ScreenConnector title={title}/>,
});
export const Controls=ControlsBase.extend({
 ...fixtureAnnotation({fixtureName:'extend-controls',fixtures:marker('extend'),controls:{
 settings:[bindSetting(normalizedSelection,{key:'selection',label:'Selection',type:'number',min:0,max:20,step:1})]
 }}),
});
export const Compatibility=meta.story({
 ...scene({fixtureName:'base',fixtures:Base,controls:{settings:[
 bindSetting(enabled,{key:'enabled',label:'Enabled',type:'boolean'}),
 bindSetting(density,{key:'density',label:'Density',type:'select',options:['regular','dense']}),
 bindSetting(label,{key:'label',label:'Label',type:'text'}),
 ]}}),
 args:{title:'Compatibility'},render:({title})=><ScreenConnector title={title}/>,
});
export const NoControls=Controls.extend({parameters:{construct:{bar:false}}});
`;
  put('example/task.stories.tsx', story);
  const canvasPath = 'example/controls.canvas.ts';
  put(
    canvasPath,
    `import {canvas,section,frame} from '@construct/core/canvas';import {Controls,Compatibility,NoControls} from './task.stories';export default canvas({title:'Live controls',sections:[section('Control frames',[frame('Controls',Controls,{device:'iphone18Pro'}),frame('Compatibility',Compatibility,{device:'iphone18Pro'}),frame('No controls',NoControls,{device:'iphone18Pro'})])]});`,
  );
  return canvasPath;
}
