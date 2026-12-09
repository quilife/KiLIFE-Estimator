import { describe, expect, it } from 'vitest';
import {
  createPriceMap,
  DEFAULT_PH_PRICE_BOOK,
  makeCustomPriceId,
} from '../data/phPriceBook';
import { createBlankProject } from '../data/tradesMeta';
import type { CustomBoqInputs, PriceItem } from '../types/estimator';
import { mergePriceBookWithDefaults } from '../utils/storage';
import { splitScheduleByMark } from './csaCalculators';
import { countPriceBookBoqLinks, evaluateProject } from './projectSummary';

describe('Manual Price Book custom items & live Price-Book-linked BOQ', () => {
  it('preserves user custom Price Book items through mergePriceBookWithDefaults', () => {
    const customDoor: PriceItem = {
      id: makeCustomPriceId('Flush Door 0.80x2.10m'),
      name: 'Flush Door 0.80×2.10m w/ Jamb & Lockset',
      unit: 'set',
      unitPrice: 6500,
      category: 'custom',
      costKind: 'material',
      spec: 'Kiln-dried marine flush door',
      isCustom: true,
    };
    const editedCement: PriceItem = {
      ...DEFAULT_PH_PRICE_BOOK[0],
      unitPrice: 260,
    };

    const merged = mergePriceBookWithDefaults([editedCement, customDoor]);
    expect(merged.find((p) => p.id === DEFAULT_PH_PRICE_BOOK[0].id)?.unitPrice).toBe(260);
    const savedCustom = merged.find((p) => p.id === customDoor.id);
    expect(savedCustom).toBeDefined();
    expect(savedCustom?.isCustom).toBe(true);
    expect(savedCustom?.costKind).toBe('material');
    expect(savedCustom?.unitPrice).toBe(6500);
  });

  it('links multiple Price Book lines (material + labor + equipment) live into BOQ and recalculates when prices change', () => {
    const doorMat: PriceItem = {
      id: 'custom_door_set',
      name: 'Flush Door Set (0.80×2.10m)',
      unit: 'set',
      unitPrice: 6500,
      category: 'custom',
      costKind: 'material',
      spec: 'Door leaf, jamb, hinges & lockset',
      isCustom: true,
    };
    const doorLab: PriceItem = {
      id: 'custom_door_install',
      name: 'Door Carpentry Installation',
      unit: 'set',
      unitPrice: 1200,
      category: 'labor',
      costKind: 'labor',
      spec: 'Hanging, lockset mortising & alignment',
      isCustom: true,
    };
    const drillEquip: PriceItem = {
      id: 'custom_router_rental',
      name: 'Power Router / Lockset Jig Rental',
      unit: 'day',
      unitPrice: 800,
      category: 'equipment',
      costKind: 'equipment',
      spec: 'Daily minor power tool allowance',
      isCustom: true,
    };

    const customInputs: CustomBoqInputs = {
      division: 'architectural',
      dpwhItemCode: 'Item 1010',
      primaryUnit: 'set',
      primaryQtyOverride: 6,
      entries: [
        {
          id: 'l1',
          mark: 'D1',
          priceId: doorMat.id,
          qty: 6,
          wastePct: 0,
          fallbackName: doorMat.name,
          fallbackUnit: doorMat.unit,
          fallbackUnitPrice: doorMat.unitPrice,
          fallbackCostKind: 'material',
        },
        {
          id: 'l2',
          mark: 'D1-L',
          priceId: doorLab.id,
          qty: 6,
          wastePct: 10, // ignored for labor
          fallbackName: doorLab.name,
          fallbackUnit: doorLab.unit,
          fallbackUnitPrice: doorLab.unitPrice,
          fallbackCostKind: 'labor',
        },
        {
          id: 'l3',
          mark: 'D1-E',
          priceId: drillEquip.id,
          qty: 1,
          wastePct: 0,
          fallbackName: drillEquip.name,
          fallbackUnit: drillEquip.unit,
          fallbackUnitPrice: drillEquip.unitPrice,
          fallbackCostKind: 'equipment',
        },
      ],
    };

    const project = createBlankProject('Custom Doors Test');
    project.laborRegionMultiplier = 0.9; // 90% regional labor factor
    project.items.push({
      id: 'boq_doors',
      createdAt: new Date().toISOString(),
      title: 'Interior Flush Doors Assembly',
      structureMark: 'D1',
      tradeId: 'custom_boq',
      inputs: customInputs,
    });

    const book1 = [...DEFAULT_PH_PRICE_BOOK, doorMat, doorLab, drillEquip];
    const eval1 = evaluateProject(project, createPriceMap(book1));
    const item1 = eval1.evaluatedItems[0];

    // Material: 6 * 6500 = 39,000
    // Labor: 6 * (1200 * 0.9) = 6,480 (wastePct ignored for labor)
    // Equipment: 1 * 800 = 800
    // Direct Cost = 46,280
    expect(item1.takeoff.division).toBe('architectural');
    expect(item1.takeoff.dpwhItemCode).toBe('Item 1010');
    expect(item1.takeoff.primaryQty).toBe(6);
    expect(item1.takeoff.primaryUnit).toBe('set');
    expect(item1.takeoff.materialCost).toBeCloseTo(39000, 2);
    expect(item1.takeoff.laborCost).toBeCloseTo(6480, 2);
    expect(item1.takeoff.equipmentCost).toBeCloseTo(800, 2);
    expect(item1.takeoff.directCost).toBeCloseTo(46280, 2);

    // Appears in Consolidated BOM under custom category
    const bomDoor = eval1.bom.find((b) => b.priceId === doorMat.id);
    expect(bomDoor).toBeDefined();
    expect(bomDoor?.category).toBe('custom');
    expect(bomDoor?.totalOrderQty).toBe(6);
    expect(bomDoor?.totalCost).toBeCloseTo(39000, 2);

    // Live price update in Price Book: raise Flush Door Set from ₱6,500 -> ₱7,500 (+₱6,000)
    const book2 = book1.map((p) =>
      p.id === doorMat.id ? { ...p, unitPrice: 7500 } : p
    );
    const eval2 = evaluateProject(project, createPriceMap(book2));
    expect(eval2.evaluatedItems[0].takeoff.materialCost).toBeCloseTo(45000, 2);
    expect(eval2.evaluatedItems[0].takeoff.directCost).toBeCloseTo(52280, 2);
    expect(eval2.bom.find((b) => b.priceId === doorMat.id)?.totalCost).toBeCloseTo(45000, 2);

    // Graceful fallback if custom item is later deleted from Price Book
    const evalAfterDelete = evaluateProject(project, createPriceMap(DEFAULT_PH_PRICE_BOOK));
    expect(evalAfterDelete.evaluatedItems[0].takeoff.materialCost).toBeCloseTo(39000, 2);
    expect(evalAfterDelete.evaluatedItems[0].takeoff.materials[0].note).toContain('Snapshot rate');

    // Link counting & mark splitting
    const links = countPriceBookBoqLinks(project);
    expect(links[doorMat.id]).toBe(1);
    expect(links[doorLab.id]).toBe(1);
    const split = splitScheduleByMark('custom_boq', customInputs, 'Doors');
    expect(split).toHaveLength(3);
  });

  it('consolidates built-in Price Book materials linked in Custom BOQ with standard calculator BOM rows', () => {
    const project = createBlankProject('BOM Merge Test');
    project.items.push(
      {
        id: 'conc_1',
        createdAt: new Date().toISOString(),
        title: 'Pad Concrete',
        tradeId: 'concrete',
        inputs: {
          shape: 'slab',
          length: 2,
          width: 2,
          thickness: 0.25, // 1 m³ -> 9 bags Class A cement
          diameter: 0,
          directVolume: 0,
          count: 1,
          mixClass: 'A',
          useReadyMix: false,
          wastePct: 0,
        },
      },
      {
        id: 'pb_extra_cement',
        createdAt: new Date().toISOString(),
        title: 'Extra Grouting Cement',
        tradeId: 'custom_boq',
        inputs: {
          division: 'civil',
          dpwhItemCode: 'Custom',
          primaryUnit: 'bag',
          entries: [
            {
              id: 'c1',
              mark: 'PB1',
              priceId: 'cement_portland_40kg',
              qty: 5,
              wastePct: 0,
            },
          ],
        },
      }
    );

    const res = evaluateProject(project, createPriceMap(DEFAULT_PH_PRICE_BOOK));
    const cementRow = res.bom.find((b) => b.priceId === 'cement_portland_40kg');
    expect(cementRow?.totalOrderQty).toBe(14); // 9 + 5 bags consolidated
    expect(cementRow?.usedInItems).toContain('Pad Concrete');
    expect(cementRow?.usedInItems).toContain('Extra Grouting Cement');
  });
});
