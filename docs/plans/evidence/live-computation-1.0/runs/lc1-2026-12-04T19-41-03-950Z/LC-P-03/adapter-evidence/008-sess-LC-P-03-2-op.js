const x=op.inFloat("x",0);
const gain=op.inFloat("gain",1);
const bias=op.inFloat("bias",0);
const result=op.outNumber("result");
function update(){result.set(gain.get()*x.get()+bias.get());}
x.onChange=update;gain.onChange=update;bias.onChange=update;update();
