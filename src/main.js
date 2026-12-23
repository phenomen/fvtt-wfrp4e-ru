import {
  duplicateItemIds,
  translatedBlightSeverity,
  translatedCareerClass,
  translatedExceptions,
  translatedGender,
  translatedGods,
  translatedHitLocation,
  translatedSkillSpec,
  translatedSpecies,
  translatedSpellDamage,
  translatedSpellDuration,
  translatedSpellRange,
  translatedSpellTarget,
  translatedSymptomSeverity,
  translatedTalentSpec,
} from "./data.js";

import {
  localizeSymptomSeverity,
  parseParentheses,
  setupBabele,
  translateList,
  translateValue,
} from "./util.js";

export async function initTranslation() {
  const isForienArmouryActive = game.modules.get("forien-armoury")?.active;

  if (isForienArmouryActive) {
    new Dialog({
      title: "Внимание!",
      content:
        "<p>Модуль <b>Forien's Armoury</b> не поддерживается и вызывает ошибки в переводе.</p>",
      buttons: {
        ok: {
          label: "ОК",
        },
      },
    }).render(true);

    return;
  }

  setupBabele("compendium");

  if (typeof Babele !== "undefined") {
    game.babele.registerConverters({
      convertEffects: (effects) => {
        if (!effects) {
          return;
        }
        return translateEffects(effects);
      },

      convertHitLocation: (hitLocation) => {
        if (!hitLocation) {
          return;
        }
        return translateValue(hitLocation, translatedHitLocation);
      },

      convertSpellRange: (range) => {
        if (!range) {
          return;
        }
        return translateValue(range, translatedSpellRange);
      },

      convertSpellDuration: (duration) => {
        if (!duration) {
          return;
        }
        return translateValue(duration, translatedSpellDuration);
      },

      convertSpellTarget: (target) => {
        if (!target) {
          return;
        }
        return translateValue(target, translatedSpellTarget);
      },

      convertSpellDamage: (damage) => {
        if (!damage) {
          return;
        }
        return translateValue(damage, translatedSpellDamage);
      },

      convertGods: (gods) => {
        if (!gods) {
          return;
        }
        return translateList(gods, translatedGods);
      },

      convertCareerClass: (careerClass) => {
        if (!careerClass) {
          return;
        }
        return translateValue(careerClass, translatedCareerClass);
      },

      // Babele 2.9+ rejects arrays in plain path mappings, so career trappings need a converter.
      // Career templates store an object here and have no translation, they are left as is.
      convertTrappings: (trappings, translation) => {
        if (!Array.isArray(trappings) || !Array.isArray(translation)) {
          return;
        }
        return translation;
      },

      convertCareerSkills: (list) => {
        if (!list) {
          return;
        }
        if (Array.isArray(list)) {
          return translateCareerItems(list, "skill", translatedSkillSpec);
        }
        if (list.list) {
          return translateTemplateItems(list, "skill", translatedSkillSpec);
        }
        return list;
      },

      convertCareerTalents: (list) => {
        if (!list) {
          return;
        }
        if (Array.isArray(list)) {
          const result = translateCareerItems(list, "talent", translatedTalentSpec);

          return result;
        }
        if (list.list) {
          const result = translateTemplateItems(list, "talent", translatedTalentSpec);

          return result;
        }
        return list;
      },

      convertActorGender: (gender) => {
        if (!gender) {
          return;
        }
        return translateValue(gender, translatedGender);
      },

      convertActorSpecies: (species) => {
        if (!species) {
          return;
        }
        return translateValue(species, translatedSpecies);
      },

      convertActorCareerClass: (careerClass) => {
        if (!careerClass) {
          return;
        }
        return translateValue(careerClass, translatedCareerClass);
      },

      // Tokens named after their actor follow its translated name. Other names need their own translation.
      convertTokenName: (value, translation, data, _compendium, translations) =>
        translation ?? ((value === data.name && translations?.name) || value),

      convertActorItems: (items) => {
        if (!items) {
          return;
        }

        return items.map((item) => {
          const { name, type } = item;
          if (!name) {
            return item;
          }

          switch (type) {
            case "skill": {
              return translateSkill(item);
            }
            case "trait":
            case "talent": {
              return translateTrait(item);
            }
            case "spell":
            case "prayer": {
              return translateSpell(item);
            }
            case "career": {
              return translateCareer(item);
            }
            case "trapping":
            case "weapon":
            case "armour":
            case "container":
            case "money":
            case "ammunition":
            case "mutation":
            case "psychology":
            case "critical":
            case "injury":
            case "disease": {
              return translateTrapping(item);
            }
            default: {
              return item;
            }
          }
        });
      },

      convertTableResults: (results, translations) =>
        results.map((data) => {
          const translation =
            translations?.[data._id] ||
            translations?.[data.name] ||
            translations?.[`${data.range[0]}-${data.range[1]}`];

          if (!translation) {
            return translateLinkedResult(data);
          }

          if (typeof translation === "string") {
            // Plain strings translate the only text a result has. For linked results it is the name.
            if (data.documentUuid) {
              return translateLinkedResult(data, translation);
            }
            const field = data.name && !data.description ? "name" : "description";
            return foundry.utils.mergeObject(data, { [field]: translation, translated: true });
          }

          return foundry.utils.mergeObject(data, {
            name: translation.name ?? data.name,
            description: translation.description ?? data.description,
            translated: true,
          });
        }),
    });
  }
}

// Results linked to a compendium document take the translated name of that document.
function translateLinkedResult(data, fallbackName) {
  const [, scope, packName, ...path] = data.documentUuid?.split(".") ?? [];

  if (!data.documentUuid?.startsWith("Compendium.") || path.length === 0) {
    return fallbackName ? foundry.utils.mergeObject(data, { name: fallbackName }) : data;
  }

  const document = { _id: path.at(-1), name: data.name };
  const translation = game.babele.translate(`${scope}.${packName}`, document, true);
  // An entry that still holds the English name must not hide a translated fallback.
  const name =
    translation?.name && translation.name !== data.name ? translation.name : fallbackName;

  return name ? foundry.utils.mergeObject(data, { name }) : data;
}

function translateDocument(name, type, pack, specs, itemData) {
  const lookup = (itemName) => {
    const _id = duplicateItemIds[`${type}:${itemName}`];
    const data = { ...(itemData ?? { type }), name: itemName, ...(_id && { _id }) };
    const { _id: _, ...result } = game.babele.translate(pack, data, true) ?? {};
    return result;
  };
  let translation = lookup(name);

  if (translation?.name) {
    return translation;
  }

  const words = parseParentheses(name);

  translation = lookup(words.main);

  if (translation?.name) {
    translation.name =
      words.sub && specs
        ? `${translation.name} (${translateValue(words.sub, specs)})`
        : translation.name;

    return translation;
  }

  return;
}

function translateSkill(item) {
  const packs = game.wfrp4e.tags.getPacksWithTag("skill");

  let translation;

  for (const pack of packs) {
    translation = translateDocument(
      item.name,
      "skill",
      pack.metadata.id,
      translatedSkillSpec,
      item,
    );

    if (translation?.name) {
      break;
    }
  }

  if (translation) {
    foundry.utils.mergeObject(item, translation);
  }

  if (translatedExceptions[item.name]) {
    item.name = translatedExceptions[item.name];
  }

  return item;
}

function translateTrait(item) {
  const packs = game.wfrp4e.tags.getPacksWithTag(["trait", "talent"]);

  let translation;

  for (const pack of packs) {
    translation = translateDocument(
      item.name,
      item.type,
      pack.metadata.id,
      translatedTalentSpec,
      item,
    );

    if (translation?.name) {
      break;
    }
  }

  if (translation) {
    const specification = item.system?.specification;
    if (specification?.value && typeof specification.value === "string") {
      specification.value =
        translateValue(specification.value, translatedTalentSpec) || specification.value;
    }

    if (Array.isArray(item.effects) && item.effects?.length > 0) {
      item.effects = translateEffects(item.effects);
    }

    foundry.utils.mergeObject(item, translation);
  }

  if (translatedExceptions[item.name]) {
    item.name = translatedExceptions[item.name];
  }

  return item;
}

function translateCareer(item) {
  const packs = game.wfrp4e.tags.getPacksWithTag("career");

  let translation;

  for (const pack of packs) {
    translation = translateDocument(item.name, "career", pack.metadata.id, undefined, item);

    if (translation?.name) {
      break;
    }
  }

  if (translation) {
    foundry.utils.mergeObject(item, translation);

    const { class: careerClass, skills, talents } = item.system || {};

    if (careerClass?.value) {
      careerClass.value = translateValue(careerClass.value, translatedCareerClass);
    }

    if (skills) {
      item.system.skills = translateCareerItems(skills, "skill", translatedSkillSpec);
    }

    if (talents) {
      item.system.talents = translateCareerItems(talents, "talent", translatedTalentSpec);
    }
  }

  return item;
}

function translateSpell(item) {
  const packs = game.wfrp4e.tags.getPacksWithTag(["spell", "prayer"]);

  let translation;

  for (const pack of packs) {
    translation = translateDocument(item.name, item.type, pack.metadata.id, undefined, item);

    if (translation?.name) {
      break;
    }
  }

  if (translation) {
    const { range, duration, target, damage, god } = item.system || {};

    if (range?.value) {
      range.value = translateValue(range.value, translatedSpellRange);
    }

    if (duration?.value) {
      duration.value = translateValue(duration.value, translatedSpellDuration);
    }

    if (target?.value) {
      target.value = translateValue(target.value, translatedSpellTarget);
    }

    if (damage?.value) {
      damage.value = translateValue(damage.value, translatedSpellDamage);
    }

    if (god?.value) {
      god.value = translateValue(god.value, translatedGods);
    }

    if (Array.isArray(item.effects) && item.effects?.length > 0) {
      item.effects = translateEffects(item.effects);
    }

    foundry.utils.mergeObject(item, translation);
  }

  return item;
}

function translateTrapping(item) {
  const packs = game.wfrp4e.tags.getPacksWithTag([
    "trapping",
    "weapon",
    "armour",
    "container",
    "money",
    "ammunition",
    "mutation",
    "psychology",
    "critical",
    "injury",
    "disease",
  ]);

  let translation;

  for (const pack of packs) {
    translation = translateDocument(item.name, item.type, pack.metadata.id, undefined, item);

    if (translation?.name) {
      break;
    }
  }

  if (translation) {
    foundry.utils.mergeObject(item, translation);
  }

  return item;
}

function translateCareerItems(list, type, specs) {
  if (!list) {
    return;
  }

  const packs = game.wfrp4e.tags.getPacksWithTag(type);

  return list.map((element) => {
    const item = element.trim();

    if (translatedExceptions[item]) {
      return translatedExceptions[item];
    }

    let translation;

    for (const pack of packs) {
      translation = translateDocument(item, type, pack.metadata.id, specs);

      if (translation?.name) {
        break;
      }
    }

    return translation?.name || item;
  });
}

function translateTemplateItems(list, type, specs) {
  if (!list.list) {
    return;
  }

  const packs = game.wfrp4e.tags.getPacksWithTag(type);

  return {
    list: list.list.map((element) => {
      if (!element.name) {
        return element;
      }

      if (translatedExceptions[element.name]) {
        element.name = translatedExceptions[element.name];
        return element;
      }

      let translation;
      for (const pack of packs) {
        translation = translateDocument(element.name, type, pack.metadata.id, specs);
        if (translation?.name) {
          break;
        }
      }

      if (translation?.name) {
        element.name = translation.name;
      }

      return element;
    }),
  };
}

function translateEffects(effects) {
  if (Array.isArray(effects) && effects?.length > 0) {
    return effects.map((effect) => translateEffect(effect));
  }
  return effects;
}

// Symptom effects are named like "Fever (Severe)".
function translateSymptom(effect) {
  const [, symptom, severity] = effect.name.match(/^([^(]+?)\s*(?:\((.+)\)\.?)?$/) ?? [];

  if (!symptom) {
    return effect;
  }

  const name = game.i18n.localize(symptom);

  if (severity) {
    const translated =
      (symptom === "Blight" && translatedBlightSeverity[severity]) ||
      translatedSymptomSeverity[severity] ||
      severity;
    effect.name = `${name} (${translated})`;
  } else {
    effect.name = name;
  }

  return localizeSymptomSeverity(effect);
}

function translateEffect(item) {
  if (item.flags?.wfrp4e?.symptom) {
    return translateSymptom(item);
  }

  const packs = game.wfrp4e.tags.getPacksWithTag(["trait", "talent", "spell"]);

  let translation;

  for (const pack of packs) {
    translation = translateDocument(
      item.name,
      "effect",
      pack.metadata.id,
      translatedTalentSpec,
      item,
    );

    if (translation?.name) {
      break;
    }
  }

  if (translation) {
    item.name = translation.name || item.name;
  } else if (translatedExceptions[item.name]) {
    item.name = translatedExceptions[item.name];
  }

  return item;
}
