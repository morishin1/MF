// Presentation of server-provided selfSteps; never changes underlying records.
(function(root){
  const defs=[
    {key:"conditions",number:"01",label:"入社条件の確認",description:"給与・入社日・勤務条件",keys:["guide","conditions"]},
    {key:"contract",number:"02",label:"契約書の確認・署名",description:"雇用契約書・誓約書",keys:["contract"]},
    {key:"intake",number:"03",label:"入社情報の登録",description:"本人情報・給与口座・必要書類",keys:["info","docs"]}
  ];
  function groupsOf(self,conditions){
    const steps=Array.isArray(self?.steps)?self.steps:[];
    const groups=defs.map(def=>{
      const children=def.keys.map(key=>steps.find(x=>x.key===key)).filter(Boolean);
      const mandatory=def.keys.filter(key=>key!=="guide");
      let state="todo",status="未完了";
      if(mandatory.some(key=>!children.some(x=>x.key===key))||children.some(x=>x.state==="unlinked")){state="unlinked";status="確認中";}
      else if(children.some(x=>x.state==="current")){state="current";status=children.some(x=>x.state==="current"&&x.actor==="employee")?"あなたの対応":"会社が準備中";}
      else if(children.every(x=>["done","na"].includes(x.state))){
        if(def.key==="conditions"&&steps.find(x=>x.key==="contract")?.state!=="done"){
          state=conditions?.ready?"available":"current";status=conditions?.ready?"確認できます":"会社が準備中";
        }else{state="done";status="手続き済み";}
      }
      return {...def,children,state,status};
    });
    const active=groups.find(g=>g.keys.includes(self?.next?.key))?.key||groups.find(g=>g.state!=="done")?.key||null;
    return {groups,active,done:groups.filter(g=>g.state==="done").length,other:steps.filter(x=>["orientation","company","complete"].includes(x.key))};
  }
  root.OnboardingThree={groupsOf};
})(globalThis);
