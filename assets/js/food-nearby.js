/*
 * Nearby: ranks the saved food and coffee places by distance from the visitor
 * and draws them on a schematic map (rings and pins, no map tiles).
 * The visitor's position is only used here in the page; it is never sent anywhere.
 */
(function () {
  "use strict";

  var SVG_NS = "http://www.w3.org/2000/svg";
  var MAP_R = 150; // outer ring radius, in SVG units
  var RIM_R = 164; // where places beyond the outer ring are parked
  var EDGE_R = 168; // no pin centre goes further out than this
  var PIN_R = 11;
  var RADII_KM = [0.3, 0.6, 1.5, 3, 6, 15, 30, 60, 150]; // each one splits into three round rings
  var FIT_COUNT = 5; // the map opens wide enough to hold this many places
  var PAGE_SIZE = 8;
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

  // Index of the smallest radius that holds the FIT_COUNT nearest places.
  function fitRadiusIndex(sortedKm) {
    if (!sortedKm.length) return 2;
    var d = sortedKm[Math.min(sortedKm.length, FIT_COUNT) - 1];
    for (var i = 0; i < RADII_KM.length; i++) {
      if (RADII_KM[i] >= d) return i;
    }
    return RADII_KM.length - 1;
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
  function relax(nodes, minDist) {
    for (var pass = 0; pass < 12; pass++) {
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
  var WALK_MIN = 10;
  var TRANSIT_KM = 3;
  var TAXI_KM = 10;
  var BANDS = [
    { id: "walk", label: "Within a " + WALK_MIN + "-minute walk", icon: "fa-person-walking" },
    { id: "transit", label: "A bus or MRT ride away", icon: "fa-train-subway" },
    { id: "taxi", label: "Worth a taxi", icon: "fa-taxi" },
    { id: "far", label: "Further away", icon: "fa-route" },
  ];

  function bandIndex(km) {
    if (walkMinutes(km) <= WALK_MIN) return 0;
    if (km <= TRANSIT_KM) return 1;
    if (km <= TAXI_KM) return 2;
    return 3;
  }

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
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

    var svg = doc.getElementById("nb-svg");
    var listEl = doc.getElementById("nb-list");
    var statusEl = doc.getElementById("nb-status");
    var locateBtn = doc.getElementById("nb-locate");
    var locateLabel = locateBtn.querySelector("span");
    var moreBtn = doc.getElementById("nb-more");
    var zoomInBtn = doc.getElementById("nb-zoom-in");
    var zoomOutBtn = doc.getElementById("nb-zoom-out");
    var keys = Array.prototype.slice.call(rootEl.querySelectorAll(".nb-key"));

    var reduceMotion = !!(win.matchMedia && win.matchMedia("(prefers-reduced-motion: reduce)").matches);

    var state = {
      on: { food: true, coffee: true }, // which of the two lists are showing
      user: null, // { lat, lng, acc } once the visitor shares a position
      error: null, // "denied" | "failed" | "unsupported"
      locating: false,
      shown: PAGE_SIZE,
      radiusIdx: 2,
      activeId: null,
    };
    var view = { located: false, farKm: null, ranked: [], pins: {} };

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

    /* Works out the centre of the map and ranks the places showing around it. */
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
      view.ranked = all.slice(0, state.shown);
    }

    function fitZoom() {
      state.radiusIdx = fitRadiusIndex(
        view.all.map(function (item) {
          return item.km;
        })
      );
    }

    /* ---------- status line ---------- */

    function renderStatus() {
      var fallback = "this starts where the pins are thickest";
      var text;
      if (state.locating) {
        text = "Finding you…";
      } else if (state.user && view.located) {
        text = "Sorted by distance from you";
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
        text = "Share your location to sort these by distance from you. It stays in your browser. Until then, " + fallback + ".";
      }
      statusEl.textContent = text;

      locateBtn.disabled = state.locating;
      if (state.locating) locateBtn.setAttribute("aria-busy", "true");
      else locateBtn.removeAttribute("aria-busy");
      locateLabel.textContent = state.locating ? "Finding you…" : state.user ? "Update location" : "Use my location";
    }

    /* ---------- map ---------- */

    function renderMap() {
      clear(svg);
      view.pins = {};
      var radiusKm = RADII_KM[state.radiusIdx];

      svg.appendChild(svgEl("line", { class: "nb-axis", x1: -MAP_R, y1: 0, x2: MAP_R, y2: 0 }));
      svg.appendChild(svgEl("line", { class: "nb-axis", x1: 0, y1: -MAP_R, x2: 0, y2: MAP_R }));
      for (var k = 1; k <= 3; k++) {
        var r = (MAP_R * k) / 3;
        svg.appendChild(svgEl("circle", { class: "nb-ring" + (k === 3 ? " nb-ring-outer" : ""), r: r }));
        svg.appendChild(svgEl("text", { class: "nb-ring-label", x: 0, y: r + 3.5 }, formatRing((radiusKm * k) / 3)));
      }

      var north = svgEl("g", { class: "nb-north", transform: "translate(160 -158)", "aria-hidden": "true" });
      north.appendChild(svgEl("path", { d: "M0 -11 L5 2 L0 -1 L-5 2 Z" }));
      north.appendChild(svgEl("text", { x: 0, y: 14 }, "N"));
      svg.appendChild(north);

      var centre = svgEl("g", { class: "nb-centre" + (view.located ? " is-you" : ""), "aria-hidden": "true" });
      if (view.located) {
        centre.appendChild(svgEl("circle", { class: "nb-pulse", r: 14 }));
        centre.appendChild(svgEl("circle", { class: "nb-you", r: 5 }));
        centre.appendChild(svgEl("text", { class: "nb-you-label", x: 0, y: 19 }, "You"));
      } else {
        centre.appendChild(svgEl("path", { class: "nb-cross", d: "M-6 0 H6 M0 -6 V6" }));
      }
      svg.appendChild(centre);

      var nodes = [{ x: 0, y: 0, fixed: true }];
      view.ranked.forEach(function (item) {
        var x = (item.off.x / radiusKm) * MAP_R;
        var y = (-item.off.y / radiusKm) * MAP_R;
        var r = Math.sqrt(x * x + y * y);
        var far = r > MAP_R;
        if (far) {
          x = (x / r) * RIM_R;
          y = (y / r) * RIM_R;
        }
        nodes.push({ x: x, y: y, far: far, item: item });
      });
      relax(nodes, PIN_R * 2 + 1);
      // Nudging crowded pins apart must not push one off the edge of the drawing.
      nodes.forEach(function (node) {
        var reach = Math.sqrt(node.x * node.x + node.y * node.y);
        if (reach > EDGE_R) {
          node.x = (node.x / reach) * EDGE_R;
          node.y = (node.y / reach) * EDGE_R;
        }
      });

      nodes.slice(1).forEach(function (node, i) {
        var item = node.item;
        var id = item.place.id;
        var cat = item.place.cat;
        var label = i + 1 + ". " + item.place.name + ", " + CAT_NAMES[cat];
        if (view.located) label += ", " + formatDistance(item.km) + " " + COMPASS_WORDS[compassIndex(item.off.x, item.off.y)];
        if (node.far) label += ", beyond the edge of the map";

        var pin = svgEl("g", {
          class: "nb-pin" + (node.far ? " is-far" : ""),
          transform: "translate(" + node.x.toFixed(1) + " " + node.y.toFixed(1) + ")",
          tabindex: "0",
          role: "button",
          "aria-label": label,
          "data-id": id,
          "data-cat": cat,
        });
        var size = node.far ? 8.5 : PIN_R;
        pin.appendChild(svgEl("circle", { class: "nb-pin-hit", r: 18 }));
        // Shape as well as colour tells the two lists apart: food is round, coffee is square.
        if (cat === "coffee") {
          pin.appendChild(svgEl("rect", { class: "nb-pin-dot", x: -size + 0.5, y: -size + 0.5, width: size * 2 - 1, height: size * 2 - 1, rx: 3.5 }));
        } else {
          pin.appendChild(svgEl("circle", { class: "nb-pin-dot", r: size }));
        }
        pin.appendChild(svgEl("text", { class: "nb-pin-no", x: 0, y: 0 }, String(i + 1)));
        pin.addEventListener("click", function () {
          openItem(id, false);
        });
        pin.addEventListener("keydown", function (event) {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openItem(id, true);
          }
        });
        svg.appendChild(pin);
        view.pins[id] = { x: node.x, y: node.y, far: node.far, el: pin, name: item.place.name, cat: cat };
      });

      var active = svgEl("g", { class: "nb-active", "aria-hidden": "true" });
      active.appendChild(svgEl("circle", { class: "nb-active-halo", r: PIN_R + 5 }));
      active.appendChild(svgEl("text", { class: "nb-active-label" }));
      svg.appendChild(active);
      paintActive();

      zoomInBtn.disabled = state.radiusIdx === 0;
      zoomOutBtn.disabled = state.radiusIdx === RADII_KM.length - 1;
    }

    /* Marks the open place on the map: a halo round its pin and its name beside it. */
    function paintActive() {
      var layer = svg.querySelector(".nb-active");
      if (!layer) return;
      for (var id in view.pins) {
        if (Object.prototype.hasOwnProperty.call(view.pins, id)) {
          view.pins[id].el.classList.toggle("is-active", id === state.activeId);
        }
      }
      var pin = state.activeId ? view.pins[state.activeId] : null;
      if (!pin) {
        layer.setAttribute("visibility", "hidden");
        return;
      }
      layer.removeAttribute("visibility");
      layer.setAttribute("data-cat", pin.cat);
      var halo = layer.querySelector(".nb-active-halo");
      var label = layer.querySelector(".nb-active-label");
      halo.setAttribute("cx", pin.x.toFixed(1));
      halo.setAttribute("cy", pin.y.toFixed(1));
      halo.setAttribute("r", pin.far ? 13 : PIN_R + 5);
      var above = pin.y - (PIN_R + 10) > -168;
      label.setAttribute("x", pin.x.toFixed(1));
      label.setAttribute("y", (above ? pin.y - (PIN_R + 10) : pin.y + PIN_R + 19).toFixed(1));
      label.setAttribute("text-anchor", pin.x > 70 ? "end" : pin.x < -70 ? "start" : "middle");
      label.textContent = shorten(pin.name, 26);
    }

    /* ---------- list ---------- */

    function renderList() {
      clear(listEl);
      var total = view.all.length;

      if (!total) {
        listEl.appendChild(el("p", "nb-empty", "Nothing saved here yet."));
      }

      // Once we know where the visitor is, the list is split by how they would get to each place.
      var bandCounts = [0, 0, 0, 0];
      if (view.located) {
        view.all.forEach(function (item) {
          bandCounts[bandIndex(item.km)] += 1;
        });
      }
      var lastBand = -1;
      function bandHeading(index) {
        var band = BANDS[index];
        var heading = el("h2", "nb-band");
        heading.setAttribute("data-band", band.id);
        var icon = el("i", "fa-solid " + band.icon);
        icon.setAttribute("aria-hidden", "true");
        heading.appendChild(icon);
        heading.appendChild(el("span", "nb-band-name", band.label));
        heading.appendChild(el("span", "nb-count", String(bandCounts[index])));
        listEl.appendChild(heading);
      }
      if (view.located && total && !bandCounts[0]) {
        bandHeading(0);
        listEl.appendChild(el("p", "nb-band-none", "Nothing this close."));
        lastBand = 0;
      }

      view.ranked.forEach(function (item, i) {
        var p = item.place;
        if (view.located) {
          var band = bandIndex(item.km);
          if (band !== lastBand) {
            bandHeading(band);
            lastBand = band;
          }
        }
        var details = el("details", "nb-item");
        details.setAttribute("name", "nb-places"); // one open at a time, where the browser supports it
        details.setAttribute("data-id", p.id);
        details.setAttribute("data-cat", p.cat);

        var summary = el("summary", "nb-summary");
        var rank = el("span", "nb-rank");
        rank.appendChild(el("span", "nb-rank-no", String(i + 1)));
        rank.appendChild(el("span", "nb-sr", " " + CAT_NAMES[p.cat]));
        summary.appendChild(rank);
        var title = el("span", "nb-title");
        title.appendChild(el("span", "nb-name", p.name));
        var tags = p.tags.length ? p.tags : p.type ? [p.type] : [];
        if (tags.length) title.appendChild(el("span", "nb-tags", tags.join(" · ")));
        summary.appendChild(title);
        if (view.located) {
          var dist = el("span", "nb-dist");
          dist.appendChild(el("span", "nb-km", formatDistance(item.km)));
          dist.appendChild(el("span", "nb-dir", COMPASS[compassIndex(item.off.x, item.off.y)]));
          summary.appendChild(dist);
        }
        var chevron = el("i", "fa-solid fa-chevron-down nb-chev");
        chevron.setAttribute("aria-hidden", "true");
        summary.appendChild(chevron);
        details.appendChild(summary);

        var body = el("div", "nb-body");
        if (p.desc) body.appendChild(el("p", "nb-desc", p.desc));
        if (p.note) body.appendChild(el("p", "nb-note", p.note));
        var facts = [];
        if (p.tags.length && p.type) facts.push(p.type);
        if (p.price) facts.push(p.price);
        if (ratingText(p)) facts.push(ratingText(p));
        if (facts.length) body.appendChild(el("p", "nb-facts", facts.join(" · ")));
        var where = [];
        if (view.located && item.km <= 2.5) where.push("About " + walkMinutes(item.km) + " min on foot");
        if (p.address) where.push(p.address);
        if (where.length) body.appendChild(el("p", "nb-facts", where.join(" · ")));
        if (p.paused) body.appendChild(el("p", "nb-flag", "Temporarily closed when I last checked."));
        if (p.approx) body.appendChild(el("p", "nb-flag", "The pin is approximate: it marks " + p.approx + "."));
        var link = el("a", "nb-link");
        link.href = mapsUrl(p);
        link.target = "_blank";
        link.rel = "noopener";
        link.appendChild(el("span", null, "Open in Google Maps"));
        var arrow = el("i", "fa-solid fa-arrow-up-right-from-square");
        arrow.setAttribute("aria-hidden", "true");
        link.appendChild(arrow);
        body.appendChild(link);
        details.appendChild(body);

        if (p.id === state.activeId) details.open = true;
        details.addEventListener("toggle", function () {
          if (details.open) {
            closeOthers(details);
            setActive(p.id);
          } else if (state.activeId === p.id) {
            setActive(null);
          }
        });
        listEl.appendChild(details);
      });

      var left = total - view.ranked.length;
      moreBtn.hidden = left <= 0;
      if (left > 0) moreBtn.textContent = "Show " + Math.min(PAGE_SIZE, left) + " more";
    }

    function closeOthers(keep) {
      var open = listEl.querySelectorAll("details[open]");
      for (var i = 0; i < open.length; i++) {
        if (open[i] !== keep) open[i].open = false;
      }
    }

    function setActive(id) {
      state.activeId = id;
      paintActive();
    }

    function findItem(id) {
      var items = listEl.querySelectorAll("details");
      for (var i = 0; i < items.length; i++) {
        if (items[i].getAttribute("data-id") === id) return items[i];
      }
      return null;
    }

    function openItem(id, moveFocus) {
      var details = findItem(id);
      if (!details) return;
      details.open = true;
      closeOthers(details);
      setActive(id);
      var summary = details.querySelector("summary");
      if (moveFocus && summary) summary.focus({ preventScroll: true });
      if (details.scrollIntoView) details.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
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
        /* the list still switches; only the shareable link is lost */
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
      state.shown = PAGE_SIZE;
      state.activeId = null;
      refresh(true);
      if (fromUser) writeHash();
    }

    function refresh(refit) {
      compute();
      if (refit) fitZoom();
      renderKeys();
      renderStatus();
      renderMap();
      renderList();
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
      if (state.radiusIdx > 0) {
        state.radiusIdx -= 1;
        renderMap();
        if (zoomInBtn.disabled) zoomOutBtn.focus();
      }
    });
    zoomOutBtn.addEventListener("click", function () {
      if (state.radiusIdx < RADII_KM.length - 1) {
        state.radiusIdx += 1;
        renderMap();
        if (zoomOutBtn.disabled) zoomInBtn.focus();
      }
    });

    moreBtn.addEventListener("click", function () {
      var before = view.ranked.length;
      state.shown += PAGE_SIZE;
      compute();
      renderMap();
      renderList();
      var added = listEl.querySelectorAll("details")[before];
      var summary = added ? added.querySelector("summary") : null;
      if (summary) summary.focus();
    });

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

    return { state: state, view: view, locate: locate, toggleCat: toggleCat };
  }

  var api = {
    init: init,
    distanceKm: distanceKm,
    offsetKm: offsetKm,
    compassIndex: compassIndex,
    formatDistance: formatDistance,
    formatRing: formatRing,
    fitRadiusIndex: fitRadiusIndex,
    densestCenter: densestCenter,
    relax: relax,
    normalise: normalise,
    mapsUrl: mapsUrl,
    ratingText: ratingText,
    walkMinutes: walkMinutes,
    bandIndex: bandIndex,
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
