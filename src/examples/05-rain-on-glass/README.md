# 05 — Rain on Glass

Water droplets on a rainy window, refracting the landscape behind. Uses a ping-pong
feedback buffer (sim pass + image pass). Mouse drag wipes the glass; fog and trails
accumulate and run downward over time.

## Background asset

`background.jpg` — landscape photo from [Lorem Picsum](https://picsum.photos) id `1018`
(served under the Unsplash License, free to use). Fetched at 1280×720:
`https://picsum.photos/id/1018/1280/720.jpg`.

To refresh the asset:

```bash
curl -L -o background.jpg "https://picsum.photos/id/1018/1280/720.jpg"
```
