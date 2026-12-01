import sharp from 'sharp';

const SAMPLE_WIDTH = 384;

/** Measure continuous left artwork in the same rendered source used for visual review. */
export async function leftArtworkContour(bytes, canvas) {
  const height = Math.max(1, Math.min(384, Math.round(SAMPLE_WIDTH * canvas.height / canvas.width)));
  const {data, info} = await sharp(bytes).resize(SAMPLE_WIDTH,height,{fit:'fill'})
    .flatten({background:'#fff'}).toColourspace('srgb').removeAlpha().raw().toBuffer({resolveWithObject:true});
  const width = info.width, stride = info.channels, count = width*height;
  const foreground = new Uint8Array(count), seen = new Uint8Array(count), queue = new Uint32Array(count);
  for (let i=0;i<count;i++) {
    const [r,g,b] = data.subarray(i*stride,i*stride+3);
    const light = Math.max(r,g,b);
    foreground[i] = light < 153 || light-Math.min(r,g,b) >= 21 ? 1 : 0;
  }
  let tail = 0;
  function visit(i) {
    if (!foreground[i] || seen[i]) return;
    seen[i]=1;
    queue[tail++]=i;
  }
  for (let y=0;y<height;y++) {
    for (let x=0;x<Math.ceil(width*.03);x++) visit(y*width+x);
  }
  const edge = new Array(height).fill(0);
  for (let head=0;head<tail;head++) {
    const i=queue[head], y=Math.floor(i/width), x=i%width;
    edge[y]=Math.max(edge[y],Math.ceil((x+1)*canvas.width/width));
    if (x>0) visit(i-1);
    if (x+1<width) visit(i+1);
    if (y>0) visit(i-width);
    if (y+1<height) visit(i+width);
  }

  // A full-slide saturated backdrop is not a side decoration. Limit this rule to a
  // genuinely separate left column, and keep legacy selection for other artwork.
  const valid = edge.filter(x=>x>canvas.width*.13).length >= height*.6 &&
    edge.filter(x=>x>canvas.width*.60).length < height*.10;
  return valid ? edge : undefined;
}
