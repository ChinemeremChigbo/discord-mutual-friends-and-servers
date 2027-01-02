set -e
mkdir -p t; cp examples/try.json t/server_info.json
b(){ env $2 npx vite build --outDir ../build/$1 > /dev/null 2>&1; }
b base X=1; b plain VITE_PLAIN=1; b small VITE_SMALL=1; b both "VITE_PLAIN=1 VITE_SMALL=1" 2>/dev/null || VITE_PLAIN=1 VITE_SMALL=1 npx vite build --outDir ../build/both >/dev/null 2>&1
mkdir -p build; go(){ echo "=== $1 | $2 | hash '$3'"; TRY_UI=build/$1 TRY_HASH=$3 python gui.py $2 --verify-ui 2>&1 | grep -E "times|after|Error|did not" ; }
go base "" ""   # warm up
for round in 1 2; do
  for ui in base plain small both; do go $ui "" ""; done
  go base t/server_info.json ""; go base t/server_info.json "#app"; go both t/server_info.json "#app"
done
