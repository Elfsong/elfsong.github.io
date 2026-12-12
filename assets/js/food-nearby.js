/*
 * Nearby: draws the saved food and coffee places on a schematic map (rings and dots, no map tiles)
 * centred on the visitor, who zooms in and out to see fewer or more of them.
 * The visitor's position is only used here in the page; it is never sent anywhere.
 */
(function () {
  "use strict";

  var SVG_NS = "http://www.w3.org/2000/svg";
  var MAP_R = 150; // the zoom level is the distance, in km, that this many SVG units stand for
  var HALF = 180; // half the shorter side of the drawing, in SVG units
  var PIN_R = 6;
  var PIN_GAP = 13; // dots are nudged apart until their centres are at least this far from each other
  var ZOOM_MIN_KM = 0.2;
  var ZOOM_MAX_KM = 120; // a little past FAR_KM, so the nearest place can always be brought onto the map
  var ZOOM_STEP = 1.5; // one press of + or -
  var FIT_COUNT = 5; // with a location, the map opens wide enough to hold this many places
  var BROWSE_KM = 3; // without one, it opens on the thickest cluster at this zoom
  var FAR_KM = 100; // farther than this from every place, the visitor's position is not a useful centre
  var CLUSTER_KM = 3;
  var DEFAULT_CENTER = { lat: 1.3521, lng: 103.8198 };
  var COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  var COMPASS_WORDS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
  var CATS = ["food", "coffee"];
  var CAT_NAMES = { food: "Good Food", coffee: "Good Coffee" };

  /* ---------- geometry ---------- */

  function toRad(deg) {
    return (deg * Math.PI) / 180;
  }

  function distanceKm(a, b) {
    var dLat = toRad(b.lat - a.lat);
    var dLng = toRad(b.lng - a.lng);
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 6371.0088 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  // East and north offset of p from center, in km. Flat-earth maths, fine at the scale of a city.
  function offsetKm(center, p) {
    var dLng = p.lng - center.lng;
    if (dLng > 180) dLng -= 360;
    if (dLng < -180) dLng += 360;
    var midLat = toRad((p.lat + center.lat) / 2);
    return { x: dLng * 111.32 * Math.cos(midLat), y: (p.lat - center.lat) * 110.574 };
  }

  function compassIndex(x, y) {
    var deg = (Math.atan2(x, y) * 180) / Math.PI; // 0 is north, clockwise
    return ((Math.round(deg / 45) % 8) + 8) % 8;
  }

  function formatDistance(km) {
    var m = Math.max(10, Math.round((km * 1000) / 10) * 10);
    if (m < 1000) return m + " m";
    if (km < 10) return km.toFixed(1) + " km";
    return Math.round(km) + " km";
  }

  function formatRing(km) {
    return km < 1 ? Math.round(km * 1000) + " m" : Math.round(km * 10) / 10 + " km";
  }

  // The smallest of 1, 2, 5 times a power of ten that is not below km: spacing for the plain scale rings.
  function niceStep(km) {
    var pow = Math.pow(10, Math.floor(Math.log(km) / Math.LN10));
    var f = km / pow;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
  }

  function clampZoom(km) {
    return Math.min(ZOOM_MAX_KM, Math.max(ZOOM_MIN_KM, km));
  }

  // The slider runs 0 (furthest out) to 100 (closest in), evenly in ratio rather than in km.
  function zoomToSlider(km) {
    return Math.round((1 - Math.log(clampZoom(km) / ZOOM_MIN_KM) / Math.log(ZOOM_MAX_KM / ZOOM_MIN_KM)) * 100);
  }

  function sliderToZoom(value) {
    return clampZoom(ZOOM_MIN_KM * Math.pow(ZOOM_MAX_KM / ZOOM_MIN_KM, 1 - value / 100));
  }

  // The zoom that holds the FIT_COUNT nearest places with a little room to spare, never closer than floorKm.
  function fitViewKm(sortedKm, floorKm) {
    if (!sortedKm.length) return clampZoom(floorKm);
    var d = sortedKm[Math.min(sortedKm.length, FIT_COUNT) - 1] * 1.15;
    return clampZoom(Math.max(floorKm, d));
  }

  // Centre of the tightest cluster of places: where the map opens when it cannot use the visitor's position.
  function densestCenter(list) {
    if (!list.length) return null;
    var best = null;
    var bestCount = 0;
    for (var i = 0; i < list.length; i++) {
      var near = [];
      for (var j = 0; j < list.length; j++) {
        if (distanceKm(list[i], list[j]) <= CLUSTER_KM) near.push(list[j]);
      }
      if (near.length > bestCount) {
        bestCount = near.length;
        best = near;
      }
    }
    var lat = 0;
    var lng = 0;
    for (var k = 0; k < best.length; k++) {
      lat += best[k].lat;
      lng += best[k].lng;
    }
    return { lat: lat / best.length, lng: lng / best.length };
  }

  // Nudges overlapping pins apart so every number stays readable. Nodes marked fixed do not move.
  function relax(nodes, minDist, passes) {
    var limit = passes || 12;
    for (var pass = 0; pass < limit; pass++) {
      var moved = false;
      for (var i = 0; i < nodes.length; i++) {
        for (var j = i + 1; j < nodes.length; j++) {
          var a = nodes[i];
          var b = nodes[j];
          if (a.fixed && b.fixed) continue;
          var dx = b.x - a.x;
          var dy = b.y - a.y;
          var d = Math.sqrt(dx * dx + dy * dy);
          if (d >= minDist) continue;
          if (d < 0.01) {
            var angle = (i * 7 + j * 3) * 0.9; // same spot: pick a repeatable direction
            dx = Math.cos(angle);
            dy = Math.sin(angle);
            d = 1;
          }
          var push = (minDist - d) / d;
          var shareA = a.fixed ? 0 : b.fixed ? 1 : 0.5;
          var shareB = b.fixed ? 0 : a.fixed ? 1 : 0.5;
          a.x -= dx * push * shareA;
          a.y -= dy * push * shareA;
          b.x += dx * push * shareB;
          b.y += dy * push * shareB;
          moved = true;
        }
      }
      if (!moved) break;
    }
    return nodes;
  }

  function normalise(list, cat) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length; i++) {
      var p = list[i] || {};
      var lat = Number(p.lat);
      var lng = Number(p.lng);
      if (!p.name || p.lat == null || p.lng == null || !isFinite(lat) || !isFinite(lng)) continue;
      out.push({
        id: cat + "-" + i,
        cat: cat,
        name: String(p.name),
        lat: lat,
        lng: lng,
        address: p.address ? String(p.address) : "",
        desc: p.desc ? String(p.desc) : "",
        note: p.note ? String(p.note) : "",
        url: p.url ? String(p.url) : "",
        tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
        type: p.type ? String(p.type) : "",
        price: p.price ? String(p.price) : "",
        rating: isFinite(Number(p.rating)) && Number(p.rating) > 0 ? Number(p.rating) : 0,
        reviews: isFinite(Number(p.reviews)) && Number(p.reviews) > 0 ? Number(p.reviews) : 0,
        approx: p.approx ? String(p.approx) : "", // set when the pin sits on a landmark (a mall, a building) rather than the door
        paused: !!p.paused, // temporarily closed when the list was last checked
      });
    }
    return out;
  }

  // Searching by name around the pin, rather than by name alone, lands on the right branch of a chain.
  function mapsUrl(p) {
    if (/^https?:\/\//.test(p.url)) return p.url;
    return "https://www.google.com/maps/search/" + encodeURIComponent(p.name) + "/@" + p.lat.toFixed(6) + "," + p.lng.toFixed(6) + ",17z";
  }

  function ratingText(p) {
    if (!p.rating) return "";
    var text = p.rating.toFixed(1) + " on Google";
    if (p.reviews) text += " (" + String(Math.round(p.reviews)).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + ")";
    return text;
  }

  function walkMinutes(km) {
    return Math.max(1, Math.round((km * 1.3 * 1000) / 80)); // streets run about 1.3x the straight line
  }

  // How you would get there: on foot within ten minutes, by bus or MRT, by taxi, or further than that.
  // Each of the first three is a ring on the map.
  var WALK_MIN = 10;
  var WALK_KM = ((WALK_MIN + 0.5) * 80) / 1300; // the straight-line distance walkMinutes still rounds to WALK_MIN
  var TRANSIT_KM = 3;
  var TAXI_KM = 10;
  var BANDS = [
    { id: "walk", km: WALK_KM, ring: "Walk \u00b7 " + WALK_MIN + " min" },
    { id: "transit", km: TRANSIT_KM, ring: "Bus / MRT \u00b7 " + TRANSIT_KM + " km" },
    { id: "taxi", km: TAXI_KM, ring: "Taxi \u00b7 " + TAXI_KM + " km" },
  ];

  function bandIndex(km) {
    if (walkMinutes(km) <= WALK_MIN) return 0;
    if (km <= TRANSIT_KM) return 1;
    if (km <= TAXI_KM) return 2;
    return 3;
  }

  // Each band has a zoom of its own, at which its ring just about fills the map.
  var TIER_FIT = 1.15;
  var RING_HOLD = 60; // a ring drawn smaller than this is too small to hold its dots, so they may spill over it

  function tierZoom(index) {
    return BANDS[index].km * TIER_FIT;
  }

  // Where on a ring of radius r its label goes: the bottom, else the right, else the lower left, else nowhere.
  function ringSpot(r, half) {
    var d = r * 0.7071;
    if (r + 14 <= half.y) return { x: 0, y: r };
    if (r + 48 <= half.x) return { x: r, y: 0 };
    if (d + 14 <= half.y && d + 48 <= half.x) return { x: -d, y: d };
    return null;
  }

  function shorten(text, max) {
    return text.length > max ? text.slice(0, max - 1).replace(/\s+$/, "") + "…" : text;
  }

  /* ---------- page ---------- */

  function init(doc) {
    var rootEl = doc.getElementById("nearby");
    var dataEl = doc.getElementById("nearby-data");
    if (!rootEl || !dataEl) return null;

    var win = doc.defaultView || window;
    var nav = win.navigator || {};
    var data = {};
    try {
      data = JSON.parse(dataEl.textContent) || {};
    } catch (e) {
      data = {};
    }

    var places = { food: normalise(data.food, "food"), coffee: normalise(data.coffee, "coffee") };
    var everything = places.food.concat(places.coffee); // one list; each place remembers which of the two it came from
    var clusterCache = {};

    var mapEl = doc.getElementById("nb-map");
    var svg = doc.getElementById("nb-svg");
    var cardEl = doc.getElementById("nb-card");
    var tiersEl = doc.getElementById("nb-tiers");
    var tallyEl = doc.getElementById("nb-tally");
    var statusEl = doc.getElementById("nb-status");
    var locateBtn = doc.getElementById("nb-locate");
    var locateLabel = locateBtn.querySelector("span");
    var zoomInBtn = doc.getElementById("nb-zoom-in");
    var zoomOutBtn = doc.getElementById("nb-zoom-out");
    var zoomRange = doc.getElementById("nb-zoom-range");
    var keys = Array.prototype.slice.call(rootEl.querySelectorAll(".nb-key"));

    var reduceMotion = !!(win.matchMedia && win.matchMedia("(prefers-reduced-motion: reduce)").matches);

    var state = {
      on: { food: true, coffee: true }, // which of the two lists are showing
      user: null, // { lat, lng, acc } once the visitor shares a position
      error: null, // "denied" | "failed" | "unsupported"
      locating: false,
      viewKm: BROWSE_KM, // zoom: the distance MAP_R stands for
      activeId: null, // the place whose card is open
    };
    var view = { located: false, farKm: null, all: [], pins: {}, order: [], hoverId: null, half: { x: HALF, y: HALF }, inView: 0 };

    function el(tag, cls, text) {
      var node = doc.createElement(tag);
      if (cls) node.className = cls;
      if (text != null) node.textContent = text;
      return node;
    }

    function svgEl(tag, attrs, text) {
      var node = doc.createElementNS(SVG_NS, tag);
      for (var key in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, key)) node.setAttribute(key, attrs[key]);
      }
      if (text != null) node.textContent = text;
      return node;
    }

    function clear(node) {
      while (node.firstChild) node.removeChild(node.firstChild);
    }

    function shownList() {
      return everything.filter(function (p) {
        return state.on[p.cat];
      });
    }

    function filterKey() {
      return CATS.filter(function (cat) {
        return state.on[cat];
      }).join("+");
    }

    /* Works out the centre of the map and how far each place showing is from it. */
    function compute() {
      var list = shownList();
      var key = filterKey();
      var center = null;
      view.located = false;
      view.farKm = null;

      if (state.user) {
        var nearest = Infinity;
        for (var i = 0; i < list.length; i++) {
          nearest = Math.min(nearest, distanceKm(state.user, list[i]));
        }
        if (!list.length || nearest <= FAR_KM) {
          center = state.user;
          view.located = true;
        } else {
          view.farKm = nearest;
        }
      }
      if (!center) {
        if (!(key in clusterCache)) clusterCache[key] = densestCenter(list);
        center = clusterCache[key] || DEFAULT_CENTER;
      }

      var all = list.map(function (p) {
        return { place: p, km: distanceKm(center, p), off: offsetKm(center, p) };
      });
      all.sort(function (a, b) {
        return a.km - b.km;
      });
      view.all = all;
    }

    function fitZoom() {
      if (!view.located) {
        state.viewKm = BROWSE_KM;
        return;
      }
      // Wide enough for the nearest few places, then out to the next of the three travel rings.
      var fit = fitViewKm(
        view.all.map(function (item) {
          return item.km;
        }),
        tierZoom(0)
      );
      for (var i = 0; i < BANDS.length; i++) {
        if (fit <= tierZoom(i) + 1e-9) {
          fit = tierZoom(i);
          break;
        }
      }
      state.viewKm = fit;
    }

    /* ---------- status line ---------- */

    function renderStatus() {
      var fallback = "this starts where the dots are thickest";
      var text;
      if (state.locating) {
        text = "Finding you…";
      } else if (state.user && view.located) {
        text = "Centred on you";
        if (state.user.acc) text += ", give or take " + formatDistance(state.user.acc / 1000);
        text += ".";
      } else if (state.user) {
        text = "Nothing here within " + FAR_KM + " km of you; the closest is " + formatDistance(view.farKm) + " away. So " + fallback + ".";
      } else if (state.error === "denied") {
        text = "Location access was declined, so " + fallback + ". You can allow it in your browser's site settings.";
      } else if (state.error === "failed") {
        text = "Couldn't get a fix on your location, so " + fallback + " for now.";
      } else if (state.error === "unsupported") {
        text = "This browser can't share a location, so " + fallback + ".";
      } else {
        text = "Share your location to centre the map on you. It stays in your browser. Until then, " + fallback + ".";
      }
      statusEl.textContent = text;

      locateBtn.disabled = state.locating;
      if (state.locating) locateBtn.setAttribute("aria-busy", "true");
      else locateBtn.removeAttribute("aria-busy");
      locateLabel.textContent = state.locating ? "Finding you…" : state.user ? "Update location" : "Use my location";
    }

    /* ---------- map ---------- */

    // Half the width and height of the drawing in SVG units. The shorter side is always HALF;
    // a wider or taller box simply shows more of the map on that side.
    function viewHalf() {
      var w = mapEl.clientWidth;
      var h = mapEl.clientHeight;
      if (!w || !h) return { x: HALF, y: HALF };
      return w >= h ? { x: (HALF * w) / h, y: HALF } : { x: HALF, y: (HALF * h) / w };
    }

    function renderMap() {
      var focusedId = null;
      var focused = doc.activeElement;
      if (focused && focused !== svg && svg.contains(focused) && focused.getAttribute) focusedId = focused.getAttribute("data-id");

      clear(svg);
      view.pins = {};
      view.order = [];
      view.hoverId = null;
      var half = viewHalf();
      view.half = half;
      var scale = MAP_R / state.viewKm; // SVG units per km
      var reach = Math.sqrt(half.x * half.x + half.y * half.y);
      var labels = [];

      // The three travel rings, widest first so each one sits on top of the last.
      if (view.located) {
        for (var b = BANDS.length - 1; b >= 0; b--) {
          var zr = BANDS[b].km * scale;
          if (zr < 3) continue;
          svg.appendChild(svgEl("circle", { class: "nb-zone", "data-band": BANDS[b].id, r: zr.toFixed(1) }));
          var zs = zr >= 28 ? ringSpot(zr, half) : null;
          if (zs) labels.push(svgEl("text", { class: "nb-zone-label", "data-band": BANDS[b].id, x: zs.x.toFixed(1), y: (zs.y + 3.5).toFixed(1) }, BANDS[b].ring));
        }
      }

      svg.appendChild(svgEl("line", { class: "nb-axis", x1: -half.x, y1: 0, x2: half.x, y2: 0 }));
      svg.appendChild(svgEl("line", { class: "nb-axis", x1: 0, y1: -half.y, x2: 0, y2: half.y }));

      // Plain dotted rings give the scale wherever the travel rings do not already.
      var step = niceStep(state.viewKm / 3);
      for (var k = 1; k <= 8; k++) {
        var ringKm = step * k;
        var rr = ringKm * scale;
        if (rr > reach) break;
        if (view.located && ringKm > WALK_KM * 0.6 && ringKm < TAXI_KM * 1.6) continue;
        svg.appendChild(svgEl("circle", { class: "nb-ring", r: rr.toFixed(1) }));
        var rs = ringSpot(rr, half);
        if (rs) labels.push(svgEl("text", { class: "nb-ring-label", x: rs.x.toFixed(1), y: (rs.y + 3.5).toFixed(1) }, formatRing(ringKm)));
      }
      labels.forEach(function (label) {
        svg.appendChild(label);
      });

      var north = svgEl("g", { class: "nb-north", transform: "translate(" + (half.x - 22).toFixed(1) + " " + (-half.y + 24).toFixed(1) + ")", "aria-hidden": "true" });
      north.appendChild(svgEl("path", { d: "M0 -11 L5 2 L0 -1 L-5 2 Z" }));
      north.appendChild(svgEl("text", { x: 0, y: 14 }, "N"));
      svg.appendChild(north);

      var centre = svgEl("g", { class: "nb-centre" + (view.located ? " is-you" : ""), "aria-hidden": "true" });
      if (view.located) {
        centre.appendChild(svgEl("circle", { class: "nb-pulse", r: 14 }));
        centre.appendChild(svgEl("circle", { class: "nb-you", r: 5 }));
        centre.appendChild(svgEl("text", { class: "nb-you-label", x: 0, y: -10 }, "You"));
      } else {
        centre.appendChild(svgEl("path", { class: "nb-cross", d: "M-6 0 H6 M0 -6 V6" }));
      }
      svg.appendChild(centre);

      // Every place close enough to the drawing to matter, nearest first.
      var nodes = [];
      if (view.located) nodes.push({ x: 0, y: 0, fixed: true });
      view.all.forEach(function (item) {
        var x = item.off.x * scale;
        var y = -item.off.y * scale;
        if (Math.abs(x) > half.x + 30 || Math.abs(y) > half.y + 30) return;
        nodes.push({ x: x, y: y, item: item });
      });
      relax(nodes, PIN_GAP, 30);
      if (view.located) {
        // Nudging crowded dots apart must not carry one across a ring into the wrong band.
        nodes.forEach(function (node) {
          if (!node.item) return;
          var band = bandIndex(node.item.km);
          var inner = band > 0 ? BANDS[band - 1].km * scale + 1 : 0;
          var outer = band < BANDS.length ? BANDS[band].km * scale - 1 : Infinity;
          if (inner < RING_HOLD) inner = 0;
          if (outer < RING_HOLD) outer = Infinity;
          var r = Math.sqrt(node.x * node.x + node.y * node.y);
          var want = Math.min(Math.max(r, inner), Math.max(inner, outer));
          if (r > 0.01 && want !== r) {
            node.x = (node.x / r) * want;
            node.y = (node.y / r) * want;
          }
        });
      }
      var shown = nodes.filter(function (node) {
        return node.item && Math.abs(node.x) <= half.x - PIN_R - 2 && Math.abs(node.y) <= half.y - PIN_R - 2;
      });
      view.inView = shown.length;

      // Drawn furthest first, so the nearest dots end up on top.
      for (var n = shown.length - 1; n >= 0; n--) drawPin(shown[n]);
      view.order = shown.map(function (node) {
        return node.item.place.id;
      });

      var active = svgEl("g", { class: "nb-active", "aria-hidden": "true" });
      active.appendChild(svgEl("circle", { class: "nb-active-halo", r: PIN_R + 5 }));
      active.appendChild(svgEl("text", { class: "nb-active-label" }));
      svg.appendChild(active);
      paintActive();
      setTabStop();
      renderZoom();
      renderTally();

      if (focusedId && view.pins[focusedId] && view.pins[focusedId].el.focus) view.pins[focusedId].el.focus();
    }

    function drawPin(node) {
      var item = node.item;
      var id = item.place.id;
      var cat = item.place.cat;
      var label = item.place.name + ", " + CAT_NAMES[cat];
      if (view.located) label += ", " + formatDistance(item.km) + " " + COMPASS_WORDS[compassIndex(item.off.x, item.off.y)];

      var pin = svgEl("g", {
        class: "nb-pin",
        transform: "translate(" + node.x.toFixed(1) + " " + node.y.toFixed(1) + ")",
        tabindex: "-1",
        role: "button",
        "aria-label": label,
        "data-id": id,
        "data-cat": cat,
      });
      pin.appendChild(svgEl("circle", { class: "nb-pin-hit", r: 11 }));
      // Shape as well as colour tells the two lists apart: food is round, coffee is square.
      if (cat === "coffee") {
        pin.appendChild(svgEl("rect", { class: "nb-pin-dot", x: -PIN_R + 0.5, y: -PIN_R + 0.5, width: PIN_R * 2 - 1, height: PIN_R * 2 - 1, rx: 2.5 }));
      } else {
        pin.appendChild(svgEl("circle", { class: "nb-pin-dot", r: PIN_R }));
      }
      pin.addEventListener("click", function () {
        select(state.activeId === id ? null : id, false);
      });
      pin.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          select(id, true);
        } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
          event.preventDefault();
          stepPin(id, 1);
        } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
          event.preventDefault();
          stepPin(id, -1);
        }
      });
      // The name shows beside a dot while the pointer or the keyboard is on it.
      function name(on) {
        return function () {
          if (on) view.hoverId = id;
          else if (view.hoverId === id) view.hoverId = null;
          paintActive();
        };
      }
      pin.addEventListener("mouseenter", name(true));
      pin.addEventListener("mouseleave", name(false));
      pin.addEventListener("focus", name(true));
      pin.addEventListener("blur", name(false));
      svg.appendChild(pin);
      view.pins[id] = { x: node.x, y: node.y, el: pin, name: item.place.name, cat: cat };
    }

    /* Marks the open place with a halo, and names it or whichever dot is under the pointer. */
    function paintActive() {
      var layer = svg.querySelector(".nb-active");
      if (!layer) return;
      for (var id in view.pins) {
        if (Object.prototype.hasOwnProperty.call(view.pins, id)) {
          view.pins[id].el.classList.toggle("is-active", id === state.activeId);
        }
      }
      var halo = layer.querySelector(".nb-active-halo");
      var label = layer.querySelector(".nb-active-label");
      var open = state.activeId ? view.pins[state.activeId] : null;
      if (open) {
        halo.removeAttribute("visibility");
        halo.setAttribute("cx", open.x.toFixed(1));
        halo.setAttribute("cy", open.y.toFixed(1));
        layer.setAttribute("data-cat", open.cat);
      } else {
        halo.setAttribute("visibility", "hidden");
      }
      var named = (view.hoverId && view.pins[view.hoverId]) || open;
      if (!named) {
        label.setAttribute("visibility", "hidden");
        label.textContent = "";
        return;
      }
      label.removeAttribute("visibility");
      var above = named.y - (PIN_R + 16) > -view.half.y;
      label.setAttribute("x", named.x.toFixed(1));
      label.setAttribute("y", (above ? named.y - (PIN_R + 7) : named.y + PIN_R + 15).toFixed(1));
      label.setAttribute("text-anchor", named.x > view.half.x - 70 ? "end" : named.x < -view.half.x + 70 ? "start" : "middle");
      label.textContent = shorten(named.name, 26);
    }

    // One dot takes part in the Tab order (the open one, else the nearest); arrow keys reach the rest.
    function setTabStop(id) {
      var stop = id && view.pins[id] ? id : state.activeId && view.pins[state.activeId] ? state.activeId : view.order[0];
      for (var key in view.pins) {
        if (Object.prototype.hasOwnProperty.call(view.pins, key)) {
          view.pins[key].el.setAttribute("tabindex", key === stop ? "0" : "-1");
        }
      }
    }

    function stepPin(id, delta) {
      var at = view.order.indexOf(id);
      var next = view.order[Math.max(0, Math.min(view.order.length - 1, at + delta))];
      if (!next || next === id) return;
      setTabStop(next);
      if (view.pins[next].el.focus) view.pins[next].el.focus();
    }

    function renderZoom() {
      var slider = String(zoomToSlider(state.viewKm));
      if (zoomRange.value !== slider) zoomRange.value = slider;
      zoomRange.setAttribute("aria-valuetext", formatRing(state.viewKm) + " across half the map");
      zoomInBtn.disabled = state.viewKm <= ZOOM_MIN_KM;
      zoomOutBtn.disabled = state.viewKm >= ZOOM_MAX_KM;
      var tiers = tiersEl.querySelectorAll(".nb-tier");
      for (var i = 0; i < tiers.length; i++) {
        tiers[i].setAttribute("aria-pressed", Math.abs(state.viewKm / tierZoom(i) - 1) < 0.02 ? "true" : "false");
      }
    }

    function renderTally() {
      var total = view.all.length;
      var seen = view.inView;
      var text;
      if (!total) {
        text = "Nothing saved here yet.";
      } else if (!seen && view.located) {
        text = "Nothing this close. The nearest place is " + formatDistance(view.all[0].km) + " away; zoom out to see it.";
      } else if (!seen) {
        text = "No places in this view. Zoom out to find some.";
      } else if (seen === total) {
        text = (total === 1 ? "The only place" : "All " + total + " places") + (total === 1 ? " is" : " are") + " on the map.";
      } else {
        // Only promise more where zooming out can deliver it: places in other cities never reach this map.
        var inReach = 0;
        for (var i = 0; i < total && view.all[i].km <= ZOOM_MAX_KM; i++) inReach += 1;
        text = seen + " of " + total + " places on the map. " + (seen < inReach && state.viewKm < ZOOM_MAX_KM ? "Zoom out for more." : "The rest are further afield.");
      }
      tallyEl.textContent = text;
    }

    // Walk, bus or MRT, taxi: each button names a ring, shows its colour and zooms the map to it.
    function renderTiers() {
      clear(tiersEl);
      tiersEl.hidden = !view.located;
      if (!view.located) return;
      BANDS.forEach(function (band, index) {
        var button = el("button", "nb-tier");
        button.type = "button";
        button.setAttribute("data-band", band.id);
        button.setAttribute("aria-pressed", "false");
        var ring = el("span", "nb-tier-ring");
        ring.setAttribute("aria-hidden", "true");
        button.appendChild(ring);
        button.appendChild(el("span", null, band.ring));
        button.addEventListener("click", function () {
          setZoom(tierZoom(index));
        });
        tiersEl.appendChild(button);
      });
    }

    /* ---------- zoom ---------- */

    function setZoom(km) {
      var next = clampZoom(km);
      if (next === state.viewKm) return;
      var lost = doc.activeElement;
      state.viewKm = next;
      renderMap();
      // A button that has just reached its limit is disabled, which would drop the keyboard focus.
      if ((lost === zoomInBtn || lost === zoomOutBtn) && lost.disabled) zoomRange.focus();
    }

    // Wheel and pinch fire many times a second; redraw once per frame at most.
    var queuedKm = null;
    var frame = 0;
    var nextFrame =
      win.requestAnimationFrame ||
      function (fn) {
        return win.setTimeout(fn, 16);
      };
    function queueZoom(km) {
      queuedKm = clampZoom(km);
      if (frame) return;
      frame = nextFrame(function () {
        frame = 0;
        var target = queuedKm;
        queuedKm = null;
        if (target != null) setZoom(target);
      });
    }

    /* ---------- the card for one place ---------- */

    function findShown(id) {
      for (var i = 0; i < view.all.length; i++) {
        if (view.all[i].place.id === id) return view.all[i];
      }
      return null;
    }

    function renderCard() {
      clear(cardEl);
      var item = state.activeId ? findShown(state.activeId) : null;
      if (!item) {
        cardEl.hidden = true;
        cardEl.removeAttribute("data-cat");
        return;
      }
      var p = item.place;
      cardEl.hidden = false;
      cardEl.setAttribute("data-cat", p.cat);

      var top = el("div", "nb-card-top");
      var list = el("span", "nb-card-list");
      var swatch = el("span", "nb-swatch");
      swatch.setAttribute("aria-hidden", "true");
      list.appendChild(swatch);
      list.appendChild(el("span", null, CAT_NAMES[p.cat]));
      top.appendChild(list);
      var close = el("button", "nb-card-close");
      close.type = "button";
      close.setAttribute("aria-label", "Close");
      var cross = el("i", "fa-solid fa-xmark");
      cross.setAttribute("aria-hidden", "true");
      close.appendChild(cross);
      close.addEventListener("click", function () {
        var pin = view.pins[p.id];
        select(null, false);
        if (pin && pin.el.focus) pin.el.focus();
      });
      top.appendChild(close);
      cardEl.appendChild(top);

      cardEl.appendChild(el("h2", "nb-card-name", p.name));
      var tags = p.tags.length ? p.tags : p.type ? [p.type] : [];
      if (tags.length) cardEl.appendChild(el("p", "nb-tags", tags.join(" · ")));
      if (view.located) {
        var band = bandIndex(item.km);
        var how = band === 0 ? "about " + walkMinutes(item.km) + " min on foot" : band === 1 ? "a bus or MRT ride" : band === 2 ? "a taxi ride" : "";
        var dist = formatDistance(item.km) + " " + COMPASS_WORDS[compassIndex(item.off.x, item.off.y)];
        var line = el("p", "nb-card-dist", how ? dist + " · " + how : dist);
        if (band < BANDS.length) line.setAttribute("data-band", BANDS[band].id);
        cardEl.appendChild(line);
      }
      if (p.desc) cardEl.appendChild(el("p", "nb-desc", p.desc));
      if (p.note) cardEl.appendChild(el("p", "nb-note", p.note));
      var facts = [];
      if (p.tags.length && p.type) facts.push(p.type);
      if (p.price) facts.push(p.price);
      if (ratingText(p)) facts.push(ratingText(p));
      if (facts.length) cardEl.appendChild(el("p", "nb-facts", facts.join(" · ")));
      if (p.address) cardEl.appendChild(el("p", "nb-facts", p.address));
      if (p.paused) cardEl.appendChild(el("p", "nb-flag", "Temporarily closed when I last checked."));
      if (p.approx) cardEl.appendChild(el("p", "nb-flag", "The dot is approximate: it marks " + p.approx + "."));
      var link = el("a", "nb-link");
      link.href = mapsUrl(p);
      link.target = "_blank";
      link.rel = "noopener";
      link.appendChild(el("span", null, "Open in Google Maps"));
      var arrow = el("i", "fa-solid fa-arrow-up-right-from-square");
      arrow.setAttribute("aria-hidden", "true");
      link.appendChild(arrow);
      cardEl.appendChild(link);
    }

    function select(id, moveFocus) {
      state.activeId = id || null;
      renderCard();
      paintActive();
      setTabStop();
      if (!state.activeId) return;
      if (moveFocus) cardEl.focus({ preventScroll: true });
      // On a narrow screen the card sits under the map; bring it into view.
      if (cardEl.scrollIntoView) cardEl.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
    }

    /* ---------- the two lists: a colour key that also switches each one on and off ---------- */

    function renderKeys() {
      keys.forEach(function (key) {
        var cat = key.getAttribute("data-cat");
        var total = places[cat].length;
        key.setAttribute("aria-pressed", state.on[cat] ? "true" : "false");
        var count = key.querySelector(".nb-count");
        if (count) count.textContent = String(total);
        key.hidden = !total; // a list with nothing in it yet does not get a key
      });
    }

    function writeHash() {
      if (!win.history || !win.history.replaceState) return;
      var only = state.on.food && state.on.coffee ? "" : state.on.coffee ? "coffee" : "food";
      try {
        win.history.replaceState(null, "", only ? "#" + only : win.location.pathname + win.location.search);
      } catch (e) {
        /* the map still switches; only the shareable link is lost */
      }
    }

    function toggleCat(cat, fromUser) {
      if (CATS.indexOf(cat) === -1) return;
      var other = cat === "food" ? "coffee" : "food";
      if (state.on[cat] && !state.on[other]) {
        // Switching off the only list showing would leave nothing, so swap to the other one instead.
        if (!places[other].length) return;
        state.on[other] = true;
      }
      state.on[cat] = !state.on[cat];
      if (state.activeId && !state.on[state.activeId.split("-")[0]]) state.activeId = null;
      // The zoom stays where the visitor left it, unless the centre itself moves with the lists showing.
      refresh(!view.located);
      if (fromUser) writeHash();
    }

    function refresh(refit) {
      compute();
      if (refit) fitZoom();
      renderKeys();
      renderStatus();
      renderTiers();
      renderMap();
      renderCard();
    }

    /* ---------- location ---------- */

    function locate() {
      if (!nav.geolocation) {
        state.error = "unsupported";
        renderStatus();
        return;
      }
      state.locating = true;
      renderStatus();
      nav.geolocation.getCurrentPosition(
        function (pos) {
          state.locating = false;
          state.error = null;
          state.user = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy || 0 };
          refresh(true);
        },
        function (err) {
          state.locating = false;
          state.error = err && err.code === 1 ? "denied" : "failed";
          renderStatus();
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
      );
    }

    /* ---------- wiring ---------- */

    keys.forEach(function (key) {
      key.addEventListener("click", function () {
        toggleCat(key.getAttribute("data-cat"), true);
      });
    });

    locateBtn.addEventListener("click", locate);

    zoomInBtn.addEventListener("click", function () {
      setZoom(state.viewKm / ZOOM_STEP);
    });
    zoomOutBtn.addEventListener("click", function () {
      setZoom(state.viewKm * ZOOM_STEP);
    });
    zoomRange.addEventListener("input", function () {
      setZoom(sliderToZoom(Number(zoomRange.value)));
    });

    // Ctrl or Cmd with the wheel, which is also what a trackpad pinch sends. A plain wheel still scrolls the page.
    mapEl.addEventListener(
      "wheel",
      function (event) {
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        var delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
        delta = Math.max(-60, Math.min(60, delta));
        queueZoom((queuedKm != null ? queuedKm : state.viewKm) * Math.exp(delta * 0.01));
      },
      { passive: false }
    );

    // Two fingers on a touch screen. One finger is left alone, so the page still scrolls past the map.
    var pinch = null;
    function spread(touches) {
      var dx = touches[0].clientX - touches[1].clientX;
      var dy = touches[0].clientY - touches[1].clientY;
      return Math.sqrt(dx * dx + dy * dy);
    }
    mapEl.addEventListener(
      "touchstart",
      function (event) {
        pinch = event.touches && event.touches.length === 2 ? { gap: spread(event.touches), km: state.viewKm } : null;
      },
      { passive: true }
    );
    mapEl.addEventListener(
      "touchmove",
      function (event) {
        if (!pinch || !event.touches || event.touches.length !== 2) return;
        event.preventDefault();
        var gap = spread(event.touches);
        if (gap > 0 && pinch.gap > 0) queueZoom((pinch.km * pinch.gap) / gap);
      },
      { passive: false }
    );
    function endPinch(event) {
      if (!event.touches || event.touches.length < 2) pinch = null;
    }
    mapEl.addEventListener("touchend", endPinch);
    mapEl.addEventListener("touchcancel", endPinch);

    // Safari reports a trackpad pinch as a gesture of its own, with the scale so far.
    var gestureKm = null;
    mapEl.addEventListener("gesturestart", function (event) {
      event.preventDefault();
      gestureKm = state.viewKm;
    });
    mapEl.addEventListener("gesturechange", function (event) {
      event.preventDefault();
      if (gestureKm != null && event.scale > 0) queueZoom(gestureKm / event.scale);
    });
    mapEl.addEventListener("gestureend", function () {
      gestureKm = null;
    });

    // A double click on the map itself zooms in a step.
    svg.addEventListener("dblclick", function (event) {
      var target = event.target;
      if (target && target.closest && target.closest(".nb-pin")) return;
      event.preventDefault();
      setZoom(state.viewKm / ZOOM_STEP);
    });

    mapEl.addEventListener("keydown", function (event) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "+" || event.key === "=") setZoom(state.viewKm / ZOOM_STEP);
      else if (event.key === "-" || event.key === "_") setZoom(state.viewKm * ZOOM_STEP);
    });

    // A click on the map itself, not on a dot, puts the card away.
    svg.addEventListener("click", function (event) {
      var target = event.target;
      if (target && target.closest && target.closest(".nb-pin")) return;
      if (state.activeId) select(null, false);
    });
    rootEl.addEventListener("keydown", function (event) {
      if (event.key !== "Escape" || !state.activeId) return;
      var pin = view.pins[state.activeId];
      select(null, false);
      if (pin && pin.el.focus) pin.el.focus();
    });

    // The drawing follows the shape of its box: wide on a desktop, tall on a phone.
    function onResize() {
      var half = viewHalf();
      if (Math.abs(half.x - view.half.x) > 0.5 || Math.abs(half.y - view.half.y) > 0.5) renderMap();
    }
    if (win.ResizeObserver) new win.ResizeObserver(onResize).observe(mapEl);
    else win.addEventListener("resize", onResize);

    // #coffee or #food opens the page on that list alone.
    var hash = (win.location.hash || "").replace("#", "");
    if (CATS.indexOf(hash) !== -1 && places[hash].length) {
      CATS.forEach(function (cat) {
        state.on[cat] = cat === hash;
      });
    }
    CATS.forEach(function (cat) {
      if (!places[cat].length) state.on[cat] = false;
    });
    if (!state.on.food && !state.on.coffee) state.on.food = true;

    rootEl.classList.add("is-ready");
    refresh(true);

    // Ask straight away only when the visitor has already said yes to this site; otherwise wait for the button.
    if (nav.geolocation && nav.permissions && nav.permissions.query) {
      try {
        nav.permissions.query({ name: "geolocation" }).then(
          function (result) {
            if (result && result.state === "granted") locate();
          },
          function () {}
        );
      } catch (e) {
        /* older browsers: the button still works */
      }
    }

    return { state: state, view: view, locate: locate, toggleCat: toggleCat, setZoom: setZoom, select: select };
  }

  var api = {
    init: init,
    distanceKm: distanceKm,
    offsetKm: offsetKm,
    compassIndex: compassIndex,
    formatDistance: formatDistance,
    formatRing: formatRing,
    niceStep: niceStep,
    clampZoom: clampZoom,
    zoomToSlider: zoomToSlider,
    sliderToZoom: sliderToZoom,
    fitViewKm: fitViewKm,
    ringSpot: ringSpot,
    densestCenter: densestCenter,
    relax: relax,
    normalise: normalise,
    mapsUrl: mapsUrl,
    ratingText: ratingText,
    walkMinutes: walkMinutes,
    bandIndex: bandIndex,
    BANDS: BANDS,
    tierZoom: tierZoom,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () {
        init(document);
      });
    } else {
      init(document);
    }
  }
})();
