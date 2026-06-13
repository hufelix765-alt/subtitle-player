(function () {
  const hero = document.getElementById("hocHero");
  const img = document.getElementById("hocHeroImg");
  if (!hero || !window.ViboPoster) return;
  void window.ViboPoster.applyHeroPoster(hero, img);
})();
